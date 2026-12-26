-- 004: 只读角色访问 PetInOS 只读视图
GRANT USAGE ON SCHEMA petinos TO petin_ro;
GRANT SELECT ON petinos.v_company_search, petinos.v_quote_check TO petin_ro;
