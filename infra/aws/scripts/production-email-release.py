#!/usr/bin/env python3
"""Production email stage (Release Train 2, section 2.4): reviewed template deltas and change-set checks. NO AWS calls. NOT RUN.

Two CloudFormation changes, each a reviewed change set, executed by production-email-release.sh (`egress` first, then `email`):
  EGRESS (the TEST-owned shared stack Ogevia-prod-NetworkEgress): the Lambda VPC endpoint policy gains exactly one invokable function, Ogevia-prd-NotificationEmail. Nothing else.
  EMAIL  (Ogevia-prd-ServiceVerificationApi): the accepted Handler code (the code deployed and verified on TEST, hash recorded by the owner); the notification email function, its role, policy
         and log group; the bounce and complaint path (key, topic, subscription, SES configuration set, event destination, two alarms); and three Handler variables. The function carries a
         recipient ALLOW-LIST, so production can send only to the owner-listed addresses until a separate, later step removes it.
  delta LIVE BASE ALL TEST OUT ALLOWLIST [ROUTES]      email: the reviewed delta (ALL minus BASE, both synthesized from the release commit) onto the LIVE production template; ALLOWLIST = comma list
  changes FILE                                         email change set: only the reviewed additions; modifies only the Handler (environment and code), the Handler policy and the reviewed dependents
  egress-delta LIVE BASE ALL OUT ARN                   egress: BASE and ALL (TEST egress stack, production with and without email) differ only by ARN in the Lambda endpoint policy; apply onto LIVE
  egress-changes FILE                                  egress change set: one in-place modification of the Lambda VPC endpoint policy
  open-delta LIVE BASE OPEN OUT ALLOWLIST              open recipients: BASE (allow-list) and OPEN (no allow-list) differ only by the email function's SES_ALLOWED_RECIPIENTS variable and the recipient identity ARNs in its one send statement; apply onto LIVE
  open-changes FILE                                    open change set: only the email function environment and the email policy are modified; nothing added or removed
  alarms-delta LIVE BASE ALARMED OUT EMAIL             SES alarm actions: BASE (open, no alarm email) and ALARMED differ only by one SNS topic, its policy, one email subscription and the two SES alarms' actions
  alarms-changes FILE                                  alarms change set: three additions (topic, policy, subscription) and two in-place alarm modifications; nothing else
  assets DIR EXPECT_JS_SHA256 | deployed ZIP EXPECT_JS_SHA256 | routes TEMPLATE N | equal A B
Requires OGEVIA_UX_SOURCE_ROOT=<checkout at the release commit> (reuses the reviewed helpers of production-ux-release.py).
"""
import base64, copy, hashlib, json, os, pathlib, runpy, sys

ROOT = pathlib.Path(os.environ['OGEVIA_UX_SOURCE_ROOT'])
UX = runpy.run_path(str(ROOT / 'infra/aws/scripts/production-ux-release.py'))
R2 = runpy.run_path(str(ROOT / 'infra/aws/scripts/production-r2-release.py'))
js_hash, handler_id, route_keys = UX['js_hash'], R2['handler_id'], R2['route_keys']
ASSETS = 'cdk-hnb659fds-assets-300094796789-us-west-2'
FN = 'Ogevia-prd-NotificationEmail'
SET = 'Ogevia-prd-Email'
ORIGIN = 'https://app.ogevia.com'
ENV_ADDED = {'EMAIL_FUNCTION_NAME', 'APP_ORIGIN', 'EMAIL_EVENTS_TOPIC_ARN'}
ADDED_COUNTS = {'AWS::Logs::LogGroup': 1, 'AWS::IAM::Role': 1, 'AWS::IAM::ManagedPolicy': 1, 'AWS::Lambda::Function': 1, 'AWS::KMS::Key': 1, 'AWS::KMS::Alias': 1, 'AWS::SNS::Topic': 1,
                'AWS::SNS::TopicPolicy': 1, 'AWS::SES::ConfigurationSet': 1, 'AWS::SES::ConfigurationSetEventDestination': 1, 'AWS::CloudWatch::Alarm': 2, 'AWS::Lambda::Permission': 1, 'AWS::SNS::Subscription': 1}
REVIEWED_DEPENDENTS = {'ComplianceSweep51D1109D', 'ApiGETv1meHandlerCDA9441F'}


def strip(t):
    """A real `cdk synth` adds a CDKMetadata resource (construct analytics) that is never part of the reviewed change; drop it from the synthesized pair before comparing."""
    t = copy.deepcopy(t); t['Resources'].pop('CDKMetadata', None); return t


def counts(added):
    out = {}
    for v in added.values():
        out[v['Type']] = out.get(v['Type'], 0) + 1
    return out


def email_delta(base, allon, allow):
    base, allon = strip(base), strip(allon)
    B, A = base['Resources'], allon['Resources']
    assert not (set(B) - set(A)), 'the email synthesis removes resources'
    assert base.get('Parameters') == allon.get('Parameters') and base.get('Outputs') == allon.get('Outputs'), 'parameters or outputs differ'
    added = {k: A[k] for k in A if k not in B}
    assert counts(added) == ADDED_COUNTS, 'the added resources are not exactly the reviewed email and bounce set: %s' % counts(added)
    hid, pid = handler_id(base), policy_id_of(base)
    changed = [k for k in B if B[k] != A[k]]
    assert sorted(changed) == sorted([hid, pid]), 'unexpected changed resources: %s' % changed
    bh, ah = copy.deepcopy(B[hid]), copy.deepcopy(A[hid])
    be, ae = bh['Properties']['Environment']['Variables'], ah['Properties']['Environment']['Variables']
    new_env = {k: ae[k] for k in ae if k not in be}
    assert set(new_env) == ENV_ADDED and all(ae[k] == be[k] for k in be), 'the Handler environment delta is not exactly %s' % sorted(ENV_ADDED)
    topic = [k for k, v in added.items() if v['Type'] == 'AWS::SNS::Topic'][0]
    assert new_env['EMAIL_FUNCTION_NAME'] == FN and new_env['APP_ORIGIN'] == ORIGIN and new_env['EMAIL_EVENTS_TOPIC_ARN'] == {'Ref': topic}, 'the new Handler variables are not the reviewed ones'
    for k in ENV_ADDED:
        del ae[k]
    assert ah == bh, 'the Handler differs in more than the three environment variables'
    bp, ap = B[pid]['Properties']['PolicyDocument']['Statement'], A[pid]['Properties']['PolicyDocument']['Statement']
    extra = [x for x in ap if x not in bp]
    fn_id = [k for k, v in added.items() if v['Type'] == 'AWS::Lambda::Function'][0]
    assert all(x in ap for x in bp) and extra == [{'Action': 'lambda:InvokeFunction', 'Effect': 'Allow', 'Resource': {'Fn::GetAtt': [fn_id, 'Arn']}, 'Sid': 'InvokeNotificationEmail'}], 'the Handler policy must gain exactly the one invoke statement'
    f = added[fn_id]['Properties']; v = f['Environment']['Variables']
    assert f['FunctionName'] == FN and f['Runtime'] == 'nodejs24.x' and set(v) == {'SES_FROM', 'SES_REPLY_TO', 'SES_CONFIGURATION_SET', 'SES_ALLOWED_RECIPIENTS'}, 'the email function is not the reviewed one'
    assert v['SES_CONFIGURATION_SET'] == SET, 'wrong configuration set'
    assert v['SES_ALLOWED_RECIPIENTS'] == allow and 1 <= len(allow.split(',')) <= 10 and '*' not in allow, 'the recipient allow-list is not exactly the owner-approved list'
    assert f.get('Code', {}).get('S3Bucket') == ASSETS, 'the email function code is not a CDK asset'
    ep = [x for x in added.values() if x['Type'] == 'AWS::IAM::ManagedPolicy'][0]['Properties']['PolicyDocument']['Statement']
    for st in ep:
        acts, res = st['Action'] if isinstance(st['Action'], list) else [st['Action']], st['Resource'] if isinstance(st['Resource'], list) else [st['Resource']]
        assert st['Effect'] == 'Allow' and not any(a == '*' or a.endswith(':*') for a in acts) and not any(r == '*' for r in res if isinstance(r, str)), 'the email policy is wider than reviewed: %s' % st
    for d in [x for x in added.values() if x['Type'] == 'AWS::CloudWatch::Alarm']:
        assert not d['Properties'].get('AlarmActions'), 'the SES alarms must not carry actions'
    topic_p = added[topic]['Properties']
    assert topic_p.get('KmsMasterKeyId'), 'the bounce topic is not encrypted'
    return added, new_env, extra[0], hid, pid, ah['Properties']['Code']


def patch_email(live, base, allon, test, allow, expected_routes=None):
    added, new_env, st, hid, pid, code = email_delta(base, allon, allow)
    L = live['Resources']
    assert not (set(added) & set(L)), 'a resource of the delta already exists in production; inspect before retrying'
    lp = L[handler_id(live)]['Properties']; le = lp['Environment']['Variables']
    assert le['DB_NAME'] == 'ogevia_prd' and le['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    assert not (ENV_ADDED & set(le)), 'the production Handler already has an email variable'
    assert not [k for k, r in L.items() if r['Type'] == 'AWS::Lambda::Function' and r['Properties'].get('FunctionName') == FN], 'the production email function already exists'
    tcode = test['Resources'][handler_id(test)]['Properties']['Code']
    assert code == tcode and set(code) == {'S3Bucket', 'S3Key'} and code['S3Bucket'] == ASSETS, 'the release Handler code is not the code deployed on TEST'
    if expected_routes is not None:
        assert len(route_keys(live)) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    new = copy.deepcopy(live)
    for k, v in added.items():
        new['Resources'][k] = copy.deepcopy(v)
    nh = new['Resources'][hid]['Properties']; nh['Environment']['Variables'].update(new_env); nh['Code'] = {'S3Bucket': code['S3Bucket'], 'S3Key': code['S3Key']}
    pol = new['Resources'][policy_id_of(live)]['Properties']['PolicyDocument']['Statement']
    assert not any(x.get('Sid') == 'InvokeNotificationEmail' for x in pol), 'the Handler policy already has the statement'
    pol.append(st)
    assert route_keys(new) == route_keys(live), 'routes changed'
    return new, code['S3Key']


def policy_id_of(t):
    ids = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::IAM::ManagedPolicy' and k.startswith('HandlerPolicy')]
    assert len(ids) == 1, 'expected exactly one Handler policy'
    return ids[0]


def check_email_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    adds, mods, fn_mods = {}, [], []
    for ch in d['Changes']:
        r = ch['ResourceChange']; typ, act, rid = r['ResourceType'], r['Action'], r['LogicalResourceId']
        assert act in ('Add', 'Modify'), 'a resource would be %s: %s' % (act, rid)
        if act == 'Add':
            adds[typ] = adds.get(typ, 0) + 1
        else:
            mods.append(rid)
            assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % rid
            assert typ in ('AWS::Lambda::Function', 'AWS::IAM::ManagedPolicy', 'AWS::Lambda::Permission', 'AWS::ApiGatewayV2::Integration', 'AWS::Events::Rule') or rid in REVIEWED_DEPENDENTS, 'unreviewed modified resource: %s' % rid
            if typ == 'AWS::Lambda::Function':
                fn_mods.append(rid)
                assert rid.startswith('Handler') and r['Scope'] == ['Properties'] and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] in ('Environment', 'Code') for x in r['Details']), 'only the Handler environment and code may change'
    assert adds == ADDED_COUNTS, 'the added resources are not exactly the reviewed set: %s' % adds
    assert len(fn_mods) == 1 and any(x.startswith('HandlerPolicy') for x in mods), 'expected the Handler function and Handler-policy modifications'


def lambda_endpoint(t):
    ids = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::EC2::VPCEndpoint' and str(r['Properties'].get('ServiceName', '')).endswith('.lambda')]
    assert len(ids) == 1, 'expected exactly one Lambda VPC endpoint'
    return ids[0]


def egress_patch(live, base, allon, arn):
    base, allon = strip(base), strip(allon)
    B, A = base['Resources'], allon['Resources']
    assert set(B) == set(A) and base.get('Outputs') == allon.get('Outputs') and base.get('Parameters') == allon.get('Parameters'), 'the egress synthesis adds or removes resources'
    changed = [k for k in B if B[k] != A[k]]; eid = lambda_endpoint(base)
    assert changed == [eid], 'unexpected changed egress resources: %s' % changed
    bs, as_ = B[eid]['Properties']['PolicyDocument']['Statement'], A[eid]['Properties']['PolicyDocument']['Statement']
    assert len(bs) == len(as_) == 1 and bs[0]['Action'] == as_[0]['Action'] == 'lambda:InvokeFunction' and bs[0]['Effect'] == as_[0]['Effect'] == 'Allow', 'unexpected endpoint policy shape'
    br = bs[0]['Resource'] if isinstance(bs[0]['Resource'], list) else [bs[0]['Resource']]; ar = as_[0]['Resource'] if isinstance(as_[0]['Resource'], list) else [as_[0]['Resource']]
    assert sorted(set(ar) - set(br)) == [arn] and not (set(br) - set(ar)), 'the endpoint policy must gain exactly %s' % arn
    other = copy.deepcopy(B[eid]); other['Properties']['PolicyDocument'] = A[eid]['Properties']['PolicyDocument']
    assert other == A[eid], 'the endpoint changes in more than its policy'
    new = copy.deepcopy(live); lid = lambda_endpoint(live)
    st = new['Resources'][lid]['Properties']['PolicyDocument']['Statement']
    assert len(st) == 1 and st[0]['Action'] == 'lambda:InvokeFunction', 'the live endpoint policy is not the reviewed shape'
    res = st[0]['Resource'] if isinstance(st[0]['Resource'], list) else [st[0]['Resource']]
    assert arn not in res and all(isinstance(x, str) and x != '*' for x in res), 'the production email function is already admitted, or the policy is not an ARN list'
    st[0]['Resource'] = res + [arn]
    return new


def check_egress_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    ch = d['Changes']; assert len(ch) == 1, 'expected exactly one change, got %d' % len(ch)
    r = ch[0]['ResourceChange']
    assert r['Action'] == 'Modify' and r['ResourceType'] == 'AWS::EC2::VPCEndpoint' and r.get('Replacement') == 'False', 'the change must be an in-place modification of one VPC endpoint'
    assert r['Scope'] == ['Properties'] and all(x['Target']['Name'] == 'PolicyDocument' for x in r['Details']), 'only the endpoint policy may change'


def _email_ids(t):
    fn = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::Lambda::Function' and k.startswith('EmailHandler')]
    pol = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::IAM::ManagedPolicy' and k.startswith('EmailPolicy')]
    assert len(fn) == 1 and len(pol) == 1, 'expected exactly one email function and one email policy'
    return fn[0], pol[0]


def _send_statement(t, pid):
    st = [x for x in t['Resources'][pid]['Properties']['PolicyDocument']['Statement'] if x.get('Sid') == 'SendFromOneIdentity']
    assert len(st) == 1, 'expected exactly one SendFromOneIdentity statement'
    return st[0]


def open_delta(live, base, opened, allow):
    base, opened = strip(base), strip(opened)
    B, O = base['Resources'], opened['Resources']
    assert set(B) == set(O) and base.get('Outputs') == opened.get('Outputs') and base.get('Parameters') == opened.get('Parameters'), 'the open synthesis adds or removes resources'
    fid, pid = _email_ids(base)
    changed = [k for k in B if B[k] != O[k]]
    assert sorted(changed) == sorted([fid, pid]), 'unexpected changed resources: %s' % changed
    addrs = allow.split(',')
    assert 1 <= len(addrs) <= 10 and '*' not in allow, 'the recipient allow-list to remove is not valid'
    be, oe = copy.deepcopy(B[fid]), copy.deepcopy(O[fid])
    bv, ov = be['Properties']['Environment']['Variables'], oe['Properties']['Environment']['Variables']
    assert bv.get('SES_ALLOWED_RECIPIENTS') == allow and 'SES_ALLOWED_RECIPIENTS' not in ov, 'the open function must lose exactly the allow-list variable'
    del bv['SES_ALLOWED_RECIPIENTS']
    assert be == oe, 'the email function differs in more than the allow-list variable'
    bst, ost = _send_statement(base, pid), _send_statement(opened, pid)
    lst = lambda st: st['Resource'] if isinstance(st['Resource'], list) else [st['Resource']]
    want = ['arn:aws:ses:us-west-2:300094796789:identity/' + a for a in addrs]
    gone = set(want) - set(lst(ost))   # a recipient that is also the sender keeps its ARN: CDK lists each ARN once, and the open statement still has the sender
    assert set(lst(bst)) - set(lst(ost)) == gone and set(lst(ost)) <= set(lst(bst)), 'the send statement must lose exactly the recipient identity ARNs'
    assert not any(x == '*' for x in lst(ost)), 'the opened send statement must not contain a wildcard'
    bp, op = copy.deepcopy(B[pid]), copy.deepcopy(O[pid])
    for st in bp['Properties']['PolicyDocument']['Statement']:
        if st.get('Sid') == 'SendFromOneIdentity':
            st['Resource'] = lst(ost) if isinstance(st['Resource'], list) else lst(ost)[0]
    assert bp == op, 'the email policy differs in more than the recipient identity ARNs'
    L = live['Resources']; lfid, lpid = _email_ids(live)
    new = copy.deepcopy(live)
    lv = new['Resources'][lfid]['Properties']['Environment']['Variables']
    assert lv.get('SES_ALLOWED_RECIPIENTS') == allow, 'the live email function allow-list is not the expected list'
    del lv['SES_ALLOWED_RECIPIENTS']
    lstmt = _send_statement(new, lpid); res = lst(lstmt)
    assert gone <= set(res), 'the live send statement does not list the recipient identities'
    lstmt['Resource'] = [x for x in res if x not in gone]
    assert lstmt['Resource'], 'the send statement would be empty'
    return new


def check_open_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    seen = []; dep = 0
    for ch in d['Changes']:
        r = ch['ResourceChange']
        assert r['Action'] == 'Modify', 'only modifications are allowed, got %s %s' % (r['Action'], r['LogicalResourceId'])
        assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % r['LogicalResourceId']
        if r['ResourceType'] == 'AWS::IAM::ManagedPolicy' and r['LogicalResourceId'].startswith('HandlerPolicy'):
            # the API function's policy refers to the email function (invoke permission), so CloudFormation re-evaluates it when the function changes; its text is
            # unchanged because the candidate is the live template with only the email function and email policy edited (open_delta). Accept ONLY that re-evaluation.
            assert r['Scope'] == ['Properties'] and r.get('Details') and all(x['Target'].get('Attribute') == 'Properties' and x['Target'].get('Name') == 'PolicyDocument' and x.get('Evaluation') == 'Dynamic' and x.get('ChangeSource') == 'ResourceAttribute' for x in r['Details']), 'unreviewed change: %s' % r['LogicalResourceId']
            dep += 1; assert dep == 1, 'more than one dependent policy re-evaluation'
            continue
        seen.append((r['ResourceType'], r['LogicalResourceId'].startswith('EmailHandler') or r['LogicalResourceId'].startswith('EmailPolicy')))
        assert seen[-1][1] and r['ResourceType'] in ('AWS::Lambda::Function', 'AWS::IAM::ManagedPolicy'), 'unreviewed change: %s' % r['LogicalResourceId']
        if r['ResourceType'] == 'AWS::Lambda::Function':
            assert r['Scope'] == ['Properties'] and all(x['Target']['Name'] == 'Environment' for x in r['Details']), 'only the email function environment may change'
    assert sorted(t for t, _ in seen) == ['AWS::IAM::ManagedPolicy', 'AWS::Lambda::Function'], 'expected exactly the email function and the email policy'


def _no_stamp(r):
    """The `ogevia:deployment-status` tag embeds the GO reference of the run that stamped the resource, so live and a new synthesis legitimately differ in that ONE tag. Compare everything else."""
    r = copy.deepcopy(r)
    if isinstance(r.get('Properties', {}).get('Tags'), list):
        r['Properties']['Tags'] = [t for t in r['Properties']['Tags'] if t.get('Key') != 'ogevia:deployment-status']
    return r


def alarms_delta(live, base, alarmed, email):
    base, alarmed = strip(base), strip(alarmed)
    B, O = base['Resources'], alarmed['Resources']
    assert base.get('Outputs') == alarmed.get('Outputs') and base.get('Parameters') == alarmed.get('Parameters'), 'the alarm synthesis changes outputs or parameters'
    assert not (set(B) - set(O)), 'the alarm synthesis removes resources'
    added = {k: O[k] for k in O if k not in B}
    assert counts(added) == {'AWS::SNS::Topic': 1, 'AWS::SNS::TopicPolicy': 1, 'AWS::SNS::Subscription': 1} and all(k.startswith('SesAlarm') for k in added), 'the alarm synthesis must add exactly one topic, its policy and one subscription'
    changed = sorted(k for k in B if B[k] != O[k])
    assert len(changed) == 2 and all(B[k]['Type'] == 'AWS::CloudWatch::Alarm' and k.startswith('Ses') for k in changed), 'only the two SES alarms may change: %s' % changed
    topic = next(k for k, v in added.items() if v['Type'] == 'AWS::SNS::Topic')
    tprops = added[topic]['Properties']
    assert set(tprops) <= {'TopicName', 'DisplayName', 'Tags'} and tprops.get('TopicName') == 'Ogevia-prd-SesAlarms', 'the alarm topic has unreviewed properties'
    sub = next(v for v in added.values() if v['Type'] == 'AWS::SNS::Subscription')['Properties']
    assert sub == {'Protocol': 'email', 'Endpoint': email.strip().lower(), 'TopicArn': {'Ref': topic}}, 'the subscription is not exactly one email subscription to the alarm topic'
    pol = next(v for v in added.values() if v['Type'] == 'AWS::SNS::TopicPolicy')['Properties']
    assert pol['Topics'] == [{'Ref': topic}], 'the topic policy must apply to the alarm topic only'
    sts = pol['PolicyDocument']['Statement']
    assert any(x['Effect'] == 'Allow' and x.get('Principal') == {'Service': 'cloudwatch.amazonaws.com'} for x in sts), 'the topic policy must let CloudWatch publish (it replaces the default policy)'
    for st in sts:
        ssl = st['Effect'] == 'Deny' and st.get('Condition') == {'Bool': {'aws:SecureTransport': 'false'}}
        cw = (st['Effect'] == 'Allow' and st.get('Principal') == {'Service': 'cloudwatch.amazonaws.com'} and st['Action'] == 'sns:Publish' and st['Resource'] == {'Ref': topic}
              and st.get('Condition') == {'StringEquals': {'aws:SourceAccount': '300094796789'}, 'ArnLike': {'aws:SourceArn': 'arn:aws:cloudwatch:us-west-2:300094796789:alarm:Ogevia-prd-Ses-*'}})
        assert ssl or cw, 'unreviewed topic policy statement'
    ref = [{'Ref': topic}]
    new = copy.deepcopy(live)
    for k in added:
        assert k not in new['Resources'], 'the live template already has %s' % k
        new['Resources'][k] = copy.deepcopy(added[k])
    for k in changed:
        b, o = copy.deepcopy(B[k]), copy.deepcopy(O[k])
        assert o['Properties'].pop('AlarmActions', None) == ref and o['Properties'].pop('OKActions', None) == ref, 'the alarm must notify the alarm topic only (alarm and ok)'
        assert 'AlarmActions' not in b['Properties'] and 'OKActions' not in b['Properties'] and b == o, 'the alarm differs in more than its actions'
        assert k in live['Resources'] and _no_stamp(live['Resources'][k]) == _no_stamp(B[k]), 'the live alarm %s is not the expected one' % k
        keep = copy.deepcopy(live['Resources'][k])   # the live alarm keeps its own tags; only its two actions are added
        keep['Properties']['AlarmActions'] = copy.deepcopy(ref); keep['Properties']['OKActions'] = copy.deepcopy(ref)
        new['Resources'][k] = keep
    return new


def check_alarms_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    adds, mods = [], []
    for ch in d['Changes']:
        r = ch['ResourceChange']
        assert r.get('Replacement') in (None, 'False'), 'replacement of %s' % r['LogicalResourceId']
        if r['Action'] == 'Add':
            adds.append(r['ResourceType']); assert r['LogicalResourceId'].startswith('SesAlarm'), 'unreviewed addition: %s' % r['LogicalResourceId']
        else:
            assert r['Action'] == 'Modify' and r['ResourceType'] == 'AWS::CloudWatch::Alarm' and r['LogicalResourceId'].startswith('Ses'), 'unreviewed change: %s %s' % (r['Action'], r['LogicalResourceId'])
            assert r['Scope'] == ['Properties'] and r.get('Details') and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] in ('AlarmActions', 'OKActions') for x in r['Details']), 'only the alarm actions may change'
            mods.append(r['LogicalResourceId'])
    assert sorted(adds) == ['AWS::SNS::Subscription', 'AWS::SNS::Topic', 'AWS::SNS::TopicPolicy'] and len(mods) == 2, 'expected three additions and two alarm modifications'


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    rd = lambda p: json.loads(pathlib.Path(p).read_text())
    if cmd == 'delta':
        new, key = patch_email(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), rd(sys.argv[5]), sys.argv[7], int(sys.argv[8]) if len(sys.argv) > 8 else None)
        pathlib.Path(sys.argv[6]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the email delta adds the email function, the bounce path and three Handler variables, replaces the Handler code with the TEST-accepted asset %s, and nothing else' % key)
    elif cmd == 'changes':
        check_email_changes(rd(sys.argv[2])); print('PASS: the change set adds only the reviewed email and bounce resources and modifies only the Handler, its policy and reviewed dependents')
    elif cmd == 'egress-delta':
        pathlib.Path(sys.argv[5]).write_text(json.dumps(egress_patch(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), sys.argv[6]), indent=2) + '\n')
        print('PASS: the Lambda endpoint policy gains exactly %s' % sys.argv[6])
    elif cmd == 'egress-changes':
        check_egress_changes(rd(sys.argv[2])); print('PASS: one in-place change to the Lambda VPC endpoint policy')
    elif cmd == 'open-delta':
        pathlib.Path(sys.argv[5]).write_text(json.dumps(open_delta(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), sys.argv[6]), indent=2) + '\n')
        print('PASS: the open delta removes only the allow-list variable and the recipient identity ARNs')
    elif cmd == 'open-changes':
        check_open_changes(rd(sys.argv[2])); print('PASS: only the email function environment and the email policy are modified')
    elif cmd == 'alarms-delta':
        pathlib.Path(sys.argv[5]).write_text(json.dumps(alarms_delta(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), sys.argv[6]), indent=2) + '\n')
        print('PASS: the alarm delta adds one topic, its policy and one email subscription, and sets the actions of the two SES alarms')
    elif cmd == 'alarms-changes':
        check_alarms_changes(rd(sys.argv[2])); print('PASS: three additions and two in-place alarm modifications')
    elif cmd == 'assets':
        d = pathlib.Path(sys.argv[2]); expected = json.loads((d / 'handler.before.json').read_text())['CodeSha256']
        assert base64.b64encode(hashlib.sha256((d / 'handler.before.zip').read_bytes()).digest()).decode() == expected, 'the rollback ZIP is not the live production code'
        got = js_hash(d / 'handler.release.zip'); print('release index.js sha256: %s' % got)
        assert got == sys.argv[3], 'the release code differs from the hash the owner recorded from the TEST capture'
        print('PASS: rollback ZIP is the live production code; release code equals the code accepted on TEST')
    elif cmd == 'deployed':
        assert js_hash(sys.argv[2]) == sys.argv[3], 'the deployed production Handler is not the accepted code'; print('PASS: deployed production Handler matches the accepted code')
    elif cmd == 'routes':
        n = len(route_keys(rd(sys.argv[2]))); assert n == int(sys.argv[3]), 'route count %d, expected %s' % (n, sys.argv[3]); print('PASS: %d routes' % n)
    elif cmd == 'equal':
        assert rd(sys.argv[2]) == rd(sys.argv[3]), 'templates differ'
    else:
        raise SystemExit('usage: delta | changes | open-delta | open-changes | alarms-delta | alarms-changes | egress-delta | egress-changes | assets | deployed | routes | equal')
