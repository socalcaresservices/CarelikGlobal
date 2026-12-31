-- 0184 (PENDING: NOT applied to any database) | CLASS: REPLACES ONE FUNCTION'S TEXT, WRITES NO ROW, IDEMPOTENT, FAILS CLOSED
-- D6 (Owner, 12/31/2026): the words the server returns for a readiness problem match the rules sheet (C7).
--   CPR or TB missing  -> "not uploaded"      (was "CPR missing.")
--   background check   -> "not cleared", keeping the reason after it
-- Only wording changes. The codes, the checks, who is blocked and what can be overridden are untouched.
-- Rollback: pending/rollback/0184_status_words.down.sql.
do $do$
declare r record; v_def text; v_oid oid := 'ogevia.readiness_message(text,text)'::regprocedure;
begin
  v_def := pg_get_functiondef(v_oid);
  for r in select * from (values
    ('when ''missing'' then '' missing.''', 'when ''missing'' then '' not uploaded.'''),
    ('''Background check result is not approved.''', '''Background check not cleared: the result is not approved.'''),
    ('''Background check is completed but clearance is not verified as approved.''', '''Background check not cleared: completed, but clearance is not verified as approved.'''),
    ('''Background check clearance has not been verified.''', '''Background check not cleared: clearance has not been verified.'''),
    ('''Background check clearance has not been verified as approved.''', '''Background check not cleared.''')
  ) as t(old_text, new_text) loop
    if position(r.new_text in v_def) > 0 then continue; end if;   -- already applied
    if position(r.old_text in v_def) = 0 then raise exception '0184: expected wording not found in readiness_message: %', r.old_text; end if;
    v_def := replace(v_def, r.old_text, r.new_text);
  end loop;
  execute v_def;
end
$do$;
