-- Rollback of 0184 (PENDING). Puts the earlier wording back.
do $do$
declare r record; v_def text; v_oid oid := 'ogevia.readiness_message(text,text)'::regprocedure;
begin
  v_def := pg_get_functiondef(v_oid);
  for r in select * from (values
    ('when ''missing'' then '' not uploaded.''', 'when ''missing'' then '' missing.'''),
    ('''Background check not cleared: the result is not approved.''', '''Background check result is not approved.'''),
    ('''Background check not cleared: completed, but clearance is not verified as approved.''', '''Background check is completed but clearance is not verified as approved.'''),
    ('''Background check not cleared: clearance has not been verified.''', '''Background check clearance has not been verified.'''),
    ('''Background check not cleared.''', '''Background check clearance has not been verified as approved.''')
  ) as t(old_text, new_text) loop
    if position(r.new_text in v_def) > 0 then continue; end if;   -- already applied
    if position(r.old_text in v_def) = 0 then raise exception '0184 rollback: expected wording not found in readiness_message: %', r.old_text; end if;
    v_def := replace(v_def, r.old_text, r.new_text);
  end loop;
  execute v_def;
end
$do$;
