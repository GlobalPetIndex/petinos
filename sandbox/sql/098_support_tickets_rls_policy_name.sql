-- 098：统一工单表 RLS 策略名，纳入全表扫描门禁
--
-- 094 建的两条策略是 fail-closed（USING/WITH CHECK 都是 tenant_id = current_tenant()），
-- 但策略名写成 support_tickets_tenant_isolation / support_messages_tenant_isolation，
-- 与 app/tests/rls.sh 第 5 步要求的 tenant_isolation 不一致，导致这两张表逃过
-- 「结构全覆盖」门禁。重命名为 tenant_isolation，语义不变。

BEGIN;

ALTER POLICY support_tickets_tenant_isolation ON petinos.support_tickets RENAME TO tenant_isolation;
ALTER POLICY support_messages_tenant_isolation ON petinos.support_ticket_messages RENAME TO tenant_isolation;

COMMIT;
