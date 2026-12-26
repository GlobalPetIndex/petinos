GRANT SELECT, INSERT, UPDATE, DELETE ON
  petinos.compliance_products, petinos.test_requirements, petinos.test_reports, petinos.factory_audits
TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE
  petinos.compliance_products_id_seq, petinos.test_requirements_id_seq,
  petinos.test_reports_id_seq, petinos.factory_audits_id_seq
TO petinos_app;
GRANT SELECT ON petinos.v_compliance_expiry TO petinos_app;
