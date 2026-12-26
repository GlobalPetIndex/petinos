/* 087 · 平台公开商品：供应商同意把商品刊登到 example.com，所有人可见
 *
 * ── 为什么是「原表加标志」而不是新表 ──────────────────────────────
 * 商品本来就在 suppliers 自己的租户里（storePull/storeImport 拉进来，RLS 隔离）。
 * 新开一张「公开商品表」意味着同一件商品存两份，任何更新（改价、下架、补图）
 * 都要双写同步，冲突永远收敛不了 —— 和 identity 那套「投影」是反过来的坑。
 * 加一个 public_visible 标志，公开 = 同一行的不同视图，没有第二份数据可漂移。
 *
 * ── 三个字段各干什么 ────────────────────────────────────────────────
 *   public_visible 供应商是否同意刊登（默认 false = 租户隔离，只有 JFPS 上见得到）
 *   published_at   何时公开（审计：事后能回答"这个商品是什么时候上架的"）
 *   source_tenant  归哪个供应商租户（冗余一列，公开读取要显示「由 XX 供应商提供」，
 *                  公开函数是 SECURITY DEFINER、不走当前租户上下文，必须有归属可查）
 *
 * ── 公开读取为什么必须走 SECURITY DEFINER ─────────────────────────
 * 公开商品池是**跨租户**的：任何人（含未登录）都能读。RLS 是 fail-closed 的，
 * 直接查 products 会被策略挡住（没有租户上下文 = 看不到任何行）。所以开一个
 * 专用函数，函数体以 owner 身份跑、只回 public_visible=true 的行。
 *
 * ── 成本价是这条链路唯一的机密 ─────────────────────────────────────
 * unit_cost 是供应商的采购成本，公开出去等于把底价递给所有买家。所以公开函数
 * **把 unit_cost 置 NULL**，绝不带出。零售价（unit_cost 在这里其实被 storePull
 * 记成了零售价 cost_basis='retail_imported'）另说 —— 公开池里保留一个"展示价"
 * 语义由调用方决定，函数层面只承诺"成本这一列不出去"。
 */

BEGIN;

/* 1) 三个字段。幂等：IF NOT EXISTS 保证迁移可重放。 */
ALTER TABLE petinos.products
  ADD COLUMN IF NOT EXISTS public_visible boolean NOT NULL DEFAULT false;
ALTER TABLE petinos.products
  ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE petinos.products
  ADD COLUMN IF NOT EXISTS source_tenant text;

COMMENT ON COLUMN petinos.products.public_visible IS
  '供应商是否同意把该商品刊登到 example.com 公开商品中心（默认 false = 仅租户内可见）';
COMMENT ON COLUMN petinos.products.published_at IS
  '商品被公开的时刻；取消公开时置回 NULL';
COMMENT ON COLUMN petinos.products.source_tenant IS
  '该商品归属的供应商租户 id（公开读取要显示供应商名，必须有归属可查）';

/* 2) 公开读取函数。SECURITY DEFINER + 固定 search_path（防劫持），
 *     只回 public_visible && active 的行，unit_cost 一律置 NULL。
 *     供应商名从 tenants 取（legal_name 优先，回落到 name）。
 *     用 SETOF 返回**精简后的列**，而不是整行 products —— 整行会带着
 *     将来新增的敏感列一起出去，白名单式返回才是默认安全。 */
DROP FUNCTION IF EXISTS petinos.public_products(text, text, integer, integer);

CREATE FUNCTION petinos.public_products(
  p_q        text    DEFAULT '',
  p_category text    DEFAULT '',
  p_limit    integer DEFAULT 200,
  p_offset   integer DEFAULT 0
)
RETURNS TABLE (
  id            bigint,
  sku           text,
  name          text,
  category      text,
  specs         text,
  unit          text,
  moq           integer,
  currency      character(3),
  stock_qty     integer,
  image_url     text,
  source_tenant text,
  supplier_name text,
  published_at  timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
  SELECT p.id, p.sku, p.name, p.category, p.specs, p.unit, p.moq,
         p.currency, p.stock_qty, p.image_url,
         p.source_tenant,
         coalesce(nullif(t.legal_name, ''), t.name) AS supplier_name,
         p.published_at
    FROM petinos.products p
    LEFT JOIN petinos.tenants t ON t.id = p.source_tenant
   WHERE p.public_visible = true
     AND p.status = 'active'
     AND (p_q = '' OR p.sku ILIKE '%' || p_q || '%' OR p.name ILIKE '%' || p_q || '%'
          OR coalesce(p.specs, '') ILIKE '%' || p_q || '%')
     AND (p_category = '' OR p.category = p_category)
   ORDER BY p.published_at DESC NULLS LAST, p.id
   LIMIT least(p_limit, 500) OFFSET greatest(p_offset, 0);
$$;

/* 公开函数是跨租户读口子，权限要最严：PUBLIC 一律收回，只给 petinos_app。
 * 注意：这里**不**收回 SELECT ON products 的公开权限 —— 那张表本身有 RLS，
 * 策略只放行当前租户；公开函数是唯一绕过租户上下文的入口。 */
REVOKE ALL ON FUNCTION petinos.public_products(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.public_products(text, text, integer, integer) TO petinos_app;

/* 3) 翻转公开状态的写函数。走当前租户上下文（RLS 兜底），
 *     应用层还会再校验一次归属。SECURITY DEFINER 不必 —— 写操作
 *     本就该受 RLS 约束，靠策略把"只能改自己租户的商品"焊死在数据库层。
 *     但翻转 published_at 需要跨两列原子更新，包成函数避免应用层
 *     拼两个 UPDATE 出现"可见了但没记时间"的半吊子状态。 */
DROP FUNCTION IF EXISTS petinos.set_product_public(bigint, boolean);

CREATE FUNCTION petinos.set_product_public(p_id bigint, p_visible boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
DECLARE
  v_tid text;
  n     int;
BEGIN
  /* 拿归属租户。这里必须读真实租户，不能信 p_id 的行 —— 用 SECURITY DEFINER
     是因为"读归属"这一步不能受 RLS 挡住（否则应用层拿不到 source_tenant 判断）。 */
  SELECT tenant_id INTO v_tid FROM petinos.products WHERE id = p_id;
  IF v_tid IS NULL THEN
    RETURN false;
  END IF;

  /* 归属必须是当前租户：供应商只能翻转自己的商品。这里是数据库层最后一道闸，
     应用层还会再校验（双重，因为这是跨租户语义最敏感的写操作）。 */
  IF v_tid IS DISTINCT FROM current_tenant() THEN
    RETURN false;
  END IF;

  UPDATE petinos.products
     SET public_visible = p_visible,
         published_at   = CASE WHEN p_visible THEN coalesce(published_at, now()) ELSE NULL END
   WHERE id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END $$;

REVOKE ALL ON FUNCTION petinos.set_product_public(bigint, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.set_product_public(bigint, boolean) TO petinos_app;

/* 4) 自检：三个字段都在 + 公开函数确实存在 + 权限没收给 PUBLIC。
 *     只验"字段在"不够 —— 删了函数也能过；只验"函数在"也不够 —— 忘了收 PUBLIC
 *     等于把公开读取口子白送给任何连接。 */
DO $$
DECLARE
  n_fields int;
  n_funcs  int;
  n_pub    int;
BEGIN
  SELECT count(*) INTO n_fields FROM information_schema.columns
   WHERE table_schema = 'petinos' AND table_name = 'products'
     AND column_name IN ('public_visible','published_at','source_tenant');
  IF n_fields < 3 THEN
    RAISE EXCEPTION '087 自检失败：products 只找到 % 个公开字段（应为 3）', n_fields;
  END IF;

  SELECT count(*) INTO n_funcs FROM pg_proc
   WHERE pronamespace = 'petinos'::regnamespace
     AND proname IN ('public_products','set_product_public');
  IF n_funcs < 2 THEN
    RAISE EXCEPTION '087 自检失败：公开函数缺失（应为 2 个）';
  END IF;

  SELECT count(*) INTO n_pub
    FROM information_schema.role_routine_grants
   WHERE routine_schema = 'petinos'
     AND routine_name IN ('public_products','set_product_public')
     AND grantee = 'PUBLIC';
  IF n_pub > 0 THEN
    RAISE EXCEPTION '087 自检失败：公开函数仍对 PUBLIC 授权';
  END IF;

  RAISE NOTICE '087 OK：公开商品字段 + 读取函数 + 翻转函数就绪（成本价不外泄）';
END $$;

COMMIT;
