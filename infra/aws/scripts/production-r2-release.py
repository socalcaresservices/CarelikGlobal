#!/usr/bin/env python3
"""Production release 2, step "code with every switch OFF": a code-only template patch plus the byte-identity checks. NO AWS calls. NOT RUN.

The production API stack is changed exactly as in the reviewed 2026-11-21 release (production-0109-release.py): the captured live production template with ONLY the
Handler Code replaced, executed as a CloudFormation change set. The new code is the Handler asset that the TEST deploy of the same release already published to the
CDK assets bucket (same account); the release is accepted only if its index.js hash equals the value the owner recorded from the TEST capture.
  patch LIVE_PRD.json TEST_LIVE.json OUT.json [ROUTES]   LIVE production template -> OUT with only the Handler Code replaced by TEST's; ROUTES = expected live production route count (276)
  assets DIR EXPECT_JS_SHA256                             DIR/handler.before.zip matches the live CodeSha256; DIR/handler.release.zip index.js hash == EXPECT_JS_SHA256
  deployed ZIP EXPECT_JS_SHA256                           the deployed production Handler's index.js hash equals the accepted one
  changes FILE                                            the change set contains only the Handler Code update (and the four reviewed dynamic ARN dependents)
  routes TEMPLATE N                                       the template has exactly N API routes (the code-only step must not add or remove any)
  equal A B                                               two templates are equal
  switches LIVE BASE ALL OUT [ROUTES_LIVE]                switches step: apply the reviewed switches-ON delta (ALL minus BASE, both synthesized from the release commit) onto the LIVE production template
  route-switch LIVE BASE ON OUT [ROUTES]                  one-route switch (careDecisions): the delta of two syntheses of the release commit must be exactly ONE added API route; apply it onto LIVE
  route-switch-changes FILE                               the one-route change set adds exactly one API route and changes nothing else
  family-switch LIVE BASE ON OUT [ROUTES]                 Parent Portal (familyAccess, familySigning, language, parentPortalOffice): the delta must be exactly the 28 reviewed API routes; apply it onto LIVE
  family-switch-changes FILE                              the change set adds exactly those 28 API routes and changes nothing else
  sd-switch LIVE BASE ON OUT [ROUTES]                     serviceDelivery (Owner-only pilot mode): the delta must be exactly the 10 reviewed API routes plus the one Handler variable SERVICE_DELIVERY_ACCESS=owner; apply it onto LIVE
  sd-switch-changes FILE                                  the change set adds exactly those 10 API routes and modifies only the Handler environment
  switch-changes FILE                                     the switches change set adds only routes, the 5-minute rule and its permission, and modifies only the identity policy and the Handler
Requires OGEVIA_UX_SOURCE_ROOT=<checkout at the release commit> (reuses the reviewed helpers of production-ux-release.py).
"""
import base64, copy, hashlib, json, os, pathlib, runpy, sys, zipfile

ROOT = pathlib.Path(os.environ['OGEVIA_UX_SOURCE_ROOT'])
UX = runpy.run_path(str(ROOT / 'infra/aws/scripts/production-ux-release.py'))
js_hash, check_changes = UX['js_hash'], UX['check_changes']
ASSETS = 'cdk-hnb659fds-assets-300094796789-us-west-2'
HOST = 'ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com'


def handler_id(t):
    ids = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::Lambda::Function' and k.startswith('Handler')]
    assert len(ids) == 1, 'expected exactly one Handler'
    return ids[0]


def route_keys(t):
    keys = [r['Properties']['RouteKey'] for r in t['Resources'].values() if r['Type'] == 'AWS::ApiGatewayV2::Route']
    assert len(keys) == len(set(keys)), 'duplicate route keys'
    return keys


def patch_template(live, test, expected_routes=None):
    rid = handler_id(live)
    p = live['Resources'][rid]['Properties']
    e = p['Environment']['Variables']
    assert e['DB_NAME'] == 'ogevia_prd' and e['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    assert e['DB_HOST'] == HOST, 'production database host differs'
    assert p['Runtime'] == 'nodejs24.x', 'production runtime changed'
    assert e['COGNITO_USER_POOL_ID'] in ('us-west-2_FHJoX71ca', {'Fn::ImportValue': 'Ogevia-prd-Auth:ExportsOutputRefUserPool19CF3AE1'}), 'dedicated production auth reference differs'
    if expected_routes is not None:
        assert len(route_keys(live)) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    tcode = test['Resources'][handler_id(test)]['Properties']['Code']
    assert set(tcode) == {'S3Bucket', 'S3Key'} and tcode['S3Bucket'] == ASSETS and str(tcode['S3Key']).endswith('.zip'), 'the TEST Handler code is not a CDK asset in the assets bucket'
    new = copy.deepcopy(live)
    new['Resources'][rid]['Properties']['Code'] = {'S3Bucket': tcode['S3Bucket'], 'S3Key': tcode['S3Key']}
    check = copy.deepcopy(new)
    check['Resources'][rid]['Properties']['Code'] = live['Resources'][rid]['Properties']['Code']
    assert check == live, 'only Handler Code may change'
    assert new != live, 'production is already on this code; inspect before retrying'
    assert route_keys(new) == route_keys(live), 'routes changed'
    return new, tcode['S3Key']


IAM_SID = 'ReplaceUnusedInvitationsAndVerifiedEmails'
IAM_ACTIONS = ['cognito-idp:AdminDeleteUser', 'cognito-idp:AdminUpdateUserAttributes']
ENV_ADDED = {'COVER_ALERT_ADDRESS_RULES': 'on', 'SERVICE_LOCATION': 'on', 'SMS_MODE': 'mock'}
ADD_TYPES = {'AWS::ApiGatewayV2::Route', 'AWS::Events::Rule', 'AWS::Lambda::Permission'}


def policy_id(t):
    ids = [k for k, r in t['Resources'].items() if r['Type'] == 'AWS::IAM::ManagedPolicy' and k.startswith('IdentityPolicy')]
    assert len(ids) == 1, 'expected exactly one identity policy'
    return ids[0]


def switches_delta(base, allon):
    """The exact difference between the switches-OFF and switches-ON syntheses of the SAME release commit; refuses anything outside the reviewed shape."""
    B, A = base['Resources'], allon['Resources']
    assert not (set(B) - set(A)), 'the switches-ON synthesis removes resources'
    assert base.get('Parameters') == allon.get('Parameters') and base.get('Outputs') == allon.get('Outputs'), 'parameters or outputs differ'
    added = {k: A[k] for k in A if k not in B}
    assert added and all(v['Type'] in ADD_TYPES for v in added.values()), 'an added resource is outside routes, the 5-minute rule and its permission'
    rules = [v for v in added.values() if v['Type'] == 'AWS::Events::Rule']
    assert len(rules) == 1 and rules[0]['Properties'].get('ScheduleExpression') == 'rate(5 minutes)', 'expected exactly the one 5-minute rule'
    changed = [k for k in B if B[k] != A[k]]
    hid, pid = handler_id(base), policy_id(base)
    assert sorted(changed) == sorted([hid, pid]), 'unexpected changed resources: %s' % changed
    bp, ap = B[pid]['Properties']['PolicyDocument']['Statement'], A[pid]['Properties']['PolicyDocument']['Statement']
    extra = [x for x in ap if x not in bp]
    assert all(x in ap for x in bp) and len(extra) == 1, 'the identity policy must gain exactly one statement and lose none'
    st = extra[0]
    assert st.get('Sid') == IAM_SID and st.get('Effect') == 'Allow' and sorted(st['Action']) == IAM_ACTIONS and set(st['Resource']) == {'Fn::ImportValue'}, 'the new IAM statement is not the reviewed Cognito statement'
    bh, ah = copy.deepcopy(B[hid]), copy.deepcopy(A[hid])
    be, ae = bh['Properties']['Environment']['Variables'], ah['Properties']['Environment']['Variables']
    new_env = {k: v for k, v in ae.items() if k not in be}
    assert new_env == ENV_ADDED and all(ae[k] == be[k] for k in be), 'the Handler environment delta is not exactly %s' % ENV_ADDED
    del ae['COVER_ALERT_ADDRESS_RULES'], ae['SERVICE_LOCATION'], ae['SMS_MODE']
    assert ah == bh, 'the Handler differs in more than the three environment variables'
    return added, st, new_env, hid, pid


def patch_switches(live, base, allon, expected_routes=None):
    added, st, new_env, hid, pid = switches_delta(base, allon)
    n_routes = sum(1 for v in added.values() if v['Type'] == 'AWS::ApiGatewayV2::Route')
    assert not (set(added) & set(live['Resources'])), 'a resource of the delta already exists in production; inspect before retrying'
    lp = live['Resources'][hid]['Properties']
    assert lp['Environment']['Variables']['DB_NAME'] == 'ogevia_prd' and lp['Environment']['Variables']['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    assert not (set(ENV_ADDED) & set(lp['Environment']['Variables'])), 'the Handler already has a switches variable'
    if expected_routes is not None:
        assert len(route_keys(live)) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    live_keys = set(route_keys(live))
    new = copy.deepcopy(live)
    for k, v in added.items():
        new['Resources'][k] = copy.deepcopy(v)
    new['Resources'][hid]['Properties']['Environment']['Variables'].update(ENV_ADDED)
    pol = new['Resources'][policy_id(live)]['Properties']['PolicyDocument']['Statement']
    assert not any(x.get('Sid') == IAM_SID for x in pol), 'the identity policy already has the statement'
    pol.append(st)
    keys = route_keys(new)
    assert len(keys) == len(live_keys) + n_routes and live_keys <= set(keys), 'live routes were lost or duplicated'
    return new, n_routes


def check_switch_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    reviewed_dependents = {'ComplianceSweep51D1109D', 'ApiGETv1meHandlerCDA9441F'}
    seen_modify = []
    for ch in d['Changes']:
        r = ch['ResourceChange']; rid, typ, act = r['LogicalResourceId'], r['ResourceType'], r['Action']
        assert act in ('Add', 'Modify'), 'a resource would be %s: %s' % (act, rid)
        if act == 'Add':
            assert typ in ADD_TYPES, 'unreviewed added resource: %s %s' % (typ, rid)
        else:
            seen_modify.append(rid)
            assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % rid
            assert typ in ('AWS::Lambda::Function', 'AWS::IAM::ManagedPolicy') or rid in reviewed_dependents or typ in ('AWS::Lambda::Permission', 'AWS::ApiGatewayV2::Integration', 'AWS::Events::Rule'), 'unreviewed modified resource: %s' % rid
            if typ == 'AWS::Lambda::Function':
                assert r['Scope'] == ['Properties'] and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] == 'Environment' for x in r['Details']), 'only the Handler environment may change'
    assert any(x.startswith('Handler') for x in seen_modify) and any(x.startswith('IdentityPolicy') for x in seen_modify), 'expected the Handler and identity-policy modifications'


def route_delta(live, base, on, expected_routes=None):
    """careDecisions: the switch-ON synthesis of the release commit differs from the switch-OFF synthesis by exactly ONE added API route, nothing else."""
    B, A = base['Resources'], on['Resources']
    assert not (set(B) - set(A)), 'the switch-ON synthesis removes resources'
    assert base.get('Parameters') == on.get('Parameters') and base.get('Outputs') == on.get('Outputs'), 'parameters or outputs differ'
    added = {k: A[k] for k in A if k not in B}
    assert len(added) == 1 and all(v['Type'] == 'AWS::ApiGatewayV2::Route' for v in added.values()), 'the delta is not exactly one API route'
    assert [k for k in B if B[k] != A[k]] == [], 'the switch changes an existing resource'
    (rid, res), = added.items()
    assert res['Properties']['RouteKey'] == 'POST /v1/care-requests/{requestId}/decision', 'the added route is not the reviewed decision route'
    assert rid not in live['Resources'] and res['Properties']['RouteKey'] not in route_keys(live), 'the route already exists in production; inspect before retrying'
    lp = live['Resources'][handler_id(live)]['Properties']['Environment']['Variables']
    assert lp['DB_NAME'] == 'ogevia_prd' and lp['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    if expected_routes is not None:
        assert len(route_keys(live)) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    new = copy.deepcopy(live)
    new['Resources'][rid] = copy.deepcopy(res)
    assert len(route_keys(new)) == len(route_keys(live)) + 1, 'live routes were lost or duplicated'
    return new


def check_route_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    ch = d['Changes']
    assert len(ch) == 1, 'the change set must contain exactly one change'
    r = ch[0]['ResourceChange']
    assert r['Action'] == 'Add' and r['ResourceType'] == 'AWS::ApiGatewayV2::Route', 'the only change must be one added API route'


FAMILY_ROUTES = [
    'GET /v1/family/me',
    'POST /v1/family/sticker',
    'GET /v1/family/clients/{clientId}/home',
    'GET /v1/family/clients/{clientId}/schedule',
    'GET /v1/family/clients/{clientId}/requests',
    'POST /v1/family/clients/{clientId}/requests/check',
    'POST /v1/family/clients/{clientId}/requests',
    'POST /v1/family/clients/{clientId}/requests/{requestId}/cancel',
    'GET /v1/family/clients/{clientId}/visits',
    'GET /v1/family/clients/{clientId}/notifications',
    'POST /v1/family/clients/{clientId}/notifications/read',
    'GET /v1/clients/{clientId}/family-access',
    'POST /v1/clients/{clientId}/family-access',
    'POST /v1/family-access/{representativeId}/resend',
    'POST /v1/family-access/entitlements/{entitlementId}/hours',
    'POST /v1/family-access/entitlements/{entitlementId}/revoke',
    'POST /v1/family-access/entitlements/{entitlementId}/details',
    'GET /v1/family/clients/{clientId}/visits/{visitId}/signing',
    'POST /v1/family/clients/{clientId}/visits/{visitId}/sign',
    'GET /v1/family/clients/{clientId}/signature-summary',
    'GET /v1/family-signing/settings',
    'POST /v1/family-signing/settings',
    'GET /v1/family-signing/unsigned',
    'GET /v1/me/language',
    'POST /v1/me/language',
]
FAMILY_ROUTES += [   # Owner/Management Parent Portal section (switch parentPortalOffice, migration 0157): three read-only routes, released together with the family routes
    'GET /v1/family-office/parents',
    'GET /v1/family-office/activity',
    'GET /v1/family-office/responses',
]


def family_delta(live, base, on, expected_routes=None):
    """Parent Portal (familyAccess + familySigning + language + parentPortalOffice): the switches-ON synthesis of the release commit differs from the switches-OFF synthesis by EXACTLY the
    28 reviewed API routes (FAMILY_ROUTES: 25 family routes + 3 office routes), nothing else: no changed, removed or other added resource, same parameters and outputs. Apply that delta onto LIVE."""
    B, A = base['Resources'], on['Resources']
    assert not (set(B) - set(A)), 'the switches-ON synthesis removes resources'
    assert base.get('Parameters') == on.get('Parameters') and base.get('Outputs') == on.get('Outputs'), 'parameters or outputs differ'
    added = {k: A[k] for k in A if k not in B}
    assert all(v['Type'] == 'AWS::ApiGatewayV2::Route' for v in added.values()), 'the delta adds something other than API routes'
    assert [k for k in B if B[k] != A[k]] == [], 'the switches change an existing resource'
    got = sorted(v['Properties']['RouteKey'] for v in added.values())
    assert len(got) == len(set(got)), 'duplicate route keys in the delta'
    assert got == sorted(FAMILY_ROUTES), 'the added routes are not exactly the %d reviewed Parent Portal routes' % len(FAMILY_ROUTES)
    lk = set(route_keys(live))
    assert not (set(got) & lk), 'a Parent Portal route already exists in production; inspect before retrying'
    assert not (set(added) & set(live['Resources'])), 'a route resource id already exists in production; inspect before retrying'
    lp = live['Resources'][handler_id(live)]['Properties']['Environment']['Variables']
    assert lp['DB_NAME'] == 'ogevia_prd' and lp['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    if expected_routes is not None:
        assert len(route_keys(live)) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    new = copy.deepcopy(live)
    for k, v in added.items():
        new['Resources'][k] = copy.deepcopy(v)
    assert len(route_keys(new)) == len(route_keys(live)) + len(FAMILY_ROUTES), 'live routes were lost or duplicated'
    return new


def check_family_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    ch = d['Changes']
    assert len(ch) == len(FAMILY_ROUTES), 'the change set must contain exactly %d changes' % len(FAMILY_ROUTES)
    for c in ch:
        r = c['ResourceChange']
        assert r['Action'] == 'Add' and r['ResourceType'] == 'AWS::ApiGatewayV2::Route', 'every change must be one added API route'


SD_ROUTES = [
    'POST /v1/visit-punch/unscheduled',
    'GET /v1/utilisation',
    'GET /v1/service-delivery',
    'GET /v1/service-concurrent-care',
    'GET /v1/concurrent-care',
    'GET /v1/concurrent-care/hours',
    'POST /v1/concurrent-care/commands',
    'POST /v1/services/{serviceId}/concurrent-care',
    'GET /v1/my-pickup-decisions',
    'POST /v1/visits/{visitId}/time-change',
    'GET /v1/visits/{visitId}/time-changes',
    'POST /v1/utilisation/settings',
    'POST /v1/utilisation/plans',
    'GET /v1/operational-overrides',
    'POST /v1/operational-overrides/commands',
    'GET /v1/care-reports',
    'POST /v1/care-reports/commands',
]
SD_ENV = {'SERVICE_DELIVERY_ACCESS': 'owner'}


def sd_delta(live, base, on, expected_routes=None):
    """serviceDelivery in the Owner-only pilot mode: the switches-ON synthesis of the release commit differs from the switches-OFF synthesis by EXACTLY the 10 reviewed API routes
    (SD_ROUTES) and ONE new Handler environment variable (SERVICE_DELIVERY_ACCESS=owner, the fail-closed mode); nothing else. Apply that delta onto LIVE."""
    B, A = base['Resources'], on['Resources']
    assert not (set(B) - set(A)), 'the switch-ON synthesis removes resources'
    assert base.get('Parameters') == on.get('Parameters') and base.get('Outputs') == on.get('Outputs'), 'parameters or outputs differ'
    added = {k: A[k] for k in A if k not in B}
    assert all(v['Type'] == 'AWS::ApiGatewayV2::Route' for v in added.values()), 'the delta adds something other than API routes'
    got = sorted(v['Properties']['RouteKey'] for v in added.values())
    assert len(got) == len(set(got)), 'duplicate route keys in the delta'
    assert got == sorted(SD_ROUTES), 'the added routes are not exactly the %d reviewed serviceDelivery routes' % len(SD_ROUTES)
    hid = handler_id(base)
    assert [k for k in B if B[k] != A[k]] == [hid], 'the switch must change only the Handler'
    bh, ah = copy.deepcopy(B[hid]), copy.deepcopy(A[hid])
    be, ae = bh['Properties']['Environment']['Variables'], ah['Properties']['Environment']['Variables']
    assert {k: v for k, v in ae.items() if k not in be} == SD_ENV and all(ae[k] == be[k] for k in be), 'the Handler environment delta is not exactly %s' % SD_ENV
    for k in SD_ENV: del ae[k]
    assert ah == bh, 'the Handler differs in more than the one environment variable'
    lk = set(route_keys(live))
    assert not (set(got) & lk), 'a serviceDelivery route already exists in production; inspect before retrying'
    assert not (set(added) & set(live['Resources'])), 'a route resource id already exists in production; inspect before retrying'
    lp = live['Resources'][handler_id(live)]['Properties']['Environment']['Variables']
    assert lp['DB_NAME'] == 'ogevia_prd' and lp['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    assert 'SERVICE_DELIVERY_ACCESS' not in lp, 'the production Handler already has SERVICE_DELIVERY_ACCESS'
    if expected_routes is not None:
        assert len(lk) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    new = copy.deepcopy(live)
    for k, v in added.items():
        new['Resources'][k] = copy.deepcopy(v)
    new['Resources'][handler_id(live)]['Properties']['Environment']['Variables'].update(SD_ENV)
    assert len(route_keys(new)) == len(lk) + len(SD_ROUTES), 'live routes were lost or duplicated'
    return new


# The Release 2 bounce/complaint SNS subscription names the Handler ARN as its endpoint; CloudFormation lists it as a (Conditional, no replacement) change whenever the Handler changes. Reviewed in the production code step.
SNS_DEPENDENT = ('AWS::SNS::Subscription', 'HandlerEmailEventsTopic66876120')


def check_sd_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    adds, mods = 0, []
    for ch in d['Changes']:
        r = ch['ResourceChange']; rid, typ, act = r['LogicalResourceId'], r['ResourceType'], r['Action']
        assert act in ('Add', 'Modify'), 'a resource would be %s: %s' % (act, rid)
        if act == 'Add':
            assert typ == 'AWS::ApiGatewayV2::Route', 'unreviewed added resource: %s %s' % (typ, rid)
            adds += 1
        else:
            assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % rid
            if typ == 'AWS::Lambda::Function':
                assert rid.startswith('Handler'), 'unreviewed modified function %s' % rid
                assert r['Scope'] == ['Properties'] and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] == 'Environment' for x in r['Details']), 'only the Handler environment may change'
                mods.append(rid)
            else:
                assert typ in ('AWS::Lambda::Permission', 'AWS::ApiGatewayV2::Integration', 'AWS::Events::Rule') or (typ, rid) == SNS_DEPENDENT, 'unreviewed modified resource: %s %s' % (typ, rid)
    assert adds == len(SD_ROUTES), 'the change set must add exactly %d routes' % len(SD_ROUTES)
    assert len(mods) == 1, 'expected exactly one modified Handler'


# Exception management, caregiver employment status and permanent data management (migrations 0165-0167): ONE reviewed change set = the TEST-accepted Handler code + exactly these
# 12 API routes (bulk-resolve belongs to the homeLabels switch, already ON in production). No switch, variable, IAM or other resource changes.
DM_ROUTES = [
    'POST /v1/visit-exceptions/bulk-resolve',
    'GET /v1/caregiver-employment',
    'GET /v1/caregivers/{caregiverRecordId}/employment-status',
    'POST /v1/caregivers/{caregiverRecordId}/employment-status',
    'POST /v1/shift-actions/bulk-cancel',
    'POST /v1/shift-actions/archive',
    'POST /v1/shift-actions/restore',
    'POST /v1/authorizations/{authorizationId}/void',
    'POST /v1/authorizations/{authorizationId}/restore',
    'GET /v1/clients/{clientId}/closure-impact',
    'POST /v1/clients/{clientId}/close-service',
    'GET /v1/records-history',
]


def dm_delta(live, test, expected_routes=None, routes=None, label='data management'):
    """LIVE with the TEST Handler code and exactly the reviewed routes (DM_ROUTES unless given) copied from TEST (their integration/authorizer references must already exist in LIVE)."""
    DM_ROUTES = globals()['DM_ROUTES'] if routes is None else routes
    new, key = patch_template(live, test, expected_routes)
    lk = set(route_keys(live))
    assert not (set(DM_ROUTES) & lk), 'a %s route already exists in production; inspect before retrying' % label
    added = {k: v for k, v in test['Resources'].items() if v['Type'] == 'AWS::ApiGatewayV2::Route' and v['Properties']['RouteKey'] in set(DM_ROUTES)}
    got = sorted(v['Properties']['RouteKey'] for v in added.values())
    assert got == sorted(DM_ROUTES), 'the TEST template does not hold exactly the %d reviewed %s routes' % (len(DM_ROUTES), label)
    assert not (set(added) & set(live['Resources'])), 'a route resource id already exists in production; inspect before retrying'
    ids = set(live['Resources'])
    def refs(x):
        if isinstance(x, dict):
            if set(x) == {'Ref'}: yield x['Ref']
            if set(x) == {'Fn::GetAtt'}: yield x['Fn::GetAtt'][0]
            for v in x.values(): yield from refs(v)
        elif isinstance(x, list):
            for v in x: yield from refs(v)
    for k, v in added.items():
        missing = [r for r in refs(v) if r not in ids and not r.startswith('AWS::')]
        assert not missing, 'route %s refers to resources that do not exist in production: %s' % (k, missing)
        new['Resources'][k] = copy.deepcopy(v)
    assert len(route_keys(new)) == len(lk) + len(DM_ROUTES), 'live routes were lost or duplicated'
    return new, key


def check_dm_changes(d, routes=None):
    DM_ROUTES = globals()['DM_ROUTES'] if routes is None else routes
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    adds, mods = 0, []
    for ch in d['Changes']:
        r = ch['ResourceChange']; rid, typ, act = r['LogicalResourceId'], r['ResourceType'], r['Action']
        assert act in ('Add', 'Modify'), 'a resource would be %s: %s' % (act, rid)
        if act == 'Add':
            assert typ == 'AWS::ApiGatewayV2::Route', 'unreviewed added resource: %s %s' % (typ, rid)
            adds += 1
        else:
            assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % rid
            if typ == 'AWS::Lambda::Function':
                assert rid.startswith('Handler'), 'unreviewed modified function %s' % rid
                assert r['Scope'] == ['Properties'] and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] == 'Code' for x in r['Details']), 'only the Handler Code may change'
                mods.append(rid)
            else:
                assert typ in ('AWS::Lambda::Permission', 'AWS::ApiGatewayV2::Integration', 'AWS::Events::Rule') or (typ, rid) == SNS_DEPENDENT, 'unreviewed modified resource: %s %s' % (typ, rid)
    assert adds == len(DM_ROUTES), 'the change set must add exactly %d routes' % len(DM_ROUTES)
    assert len(mods) == 1, 'expected exactly one modified Handler'


# January release (migrations 0170-0185, 0187, 0188; 0186 and its shiftSwap route are HELD): ONE reviewed change set = the TEST-accepted Handler code + exactly these
# 20 API routes, which are the routes of the five switches cprTbReceived (1), officeAccess (4), officeProfile (6), shiftExceptions (6) and assignmentRequests (3).
# No variable, IAM or other resource changes. Office limits are a database setting per agency (OFF by default, 0171): adding the officeAccess routes turns nothing on.
JAN_ROUTES = [
    'POST /v1/caregivers/{caregiverRecordId}/cpr-tb/received',
    'GET /v1/office-access',
    'POST /v1/office-access/grants',
    'POST /v1/office-access/enforcement',
    'GET /v1/office-access/history',
    'GET /v1/office-profile',
    'POST /v1/office-profile',
    'POST /v1/services/{serviceId}/offices',
    'GET /v1/caregivers/{caregiverRecordId}/travel-preference',
    'POST /v1/caregivers/{caregiverRecordId}/travel-preference',
    'GET /v1/caregivers/{caregiverRecordId}/cpr-tb/receipts',
    'GET /v1/caregivers/{caregiverRecordId}/shift-exceptions',
    'POST /v1/caregivers/{caregiverRecordId}/shift-exceptions',
    'POST /v1/shift-exceptions/{exceptionId}/revoke',
    'GET /v1/shift-override',
    'POST /v1/shift-override/preview',
    'POST /v1/shift-override',
    'GET /v1/assignment-change-requests',
    'POST /v1/assignment-change-requests',
    'POST /v1/assignment-change-requests/{requestId}/decision',
]
JAN_HELD = ['POST /v1/shift-swaps']


def jan_delta(live, test, expected_routes=None):
    """The datamanagement shape with the January routes. The held shift-swap route must not be live on TEST or production: it would mean the release is not the approved one."""
    for t, where in ((live, 'production'), (test, 'TEST')):
        assert not (set(JAN_HELD) & set(route_keys(t))), 'the held shift-swap route exists on %s; this release does not include it' % where
    return dm_delta(live, test, expected_routes, JAN_ROUTES, 'January')


SD_ACCESS_MODES = ('management', 'all')


def sd_access_delta(live, mode, expected_routes=None):
    """After the Owner-only serviceDelivery step: change ONLY the Handler variable SERVICE_DELIVERY_ACCESS from 'owner' to 'management' or 'all' (the value accepted on TEST was 'all').
    No route, code, IAM or other setting changes. Fail-closed: anything else in LIVE that is not as expected refuses."""
    assert mode in SD_ACCESS_MODES, 'the mode must be one of %s' % ', '.join(SD_ACCESS_MODES)
    hid = handler_id(live)
    env = live['Resources'][hid]['Properties']['Environment']['Variables']
    assert env['DB_NAME'] == 'ogevia_prd' and env['OGEVIA_ENV'] == 'prd', 'not the production Handler'
    assert env.get('SERVICE_DELIVERY_ACCESS') == 'owner', 'the production Handler is not in the Owner-only mode (run the servicedelivery step first)'
    keys = set(route_keys(live))
    assert set(SD_ROUTES) <= keys, 'the serviceDelivery routes are not all live'
    if expected_routes is not None:
        assert len(keys) == expected_routes, 'the live production route count is not the expected %s' % expected_routes
    new = copy.deepcopy(live)
    new['Resources'][hid]['Properties']['Environment']['Variables']['SERVICE_DELIVERY_ACCESS'] = mode
    return new


def check_sd_access_changes(d):
    assert d['Status'] == 'CREATE_COMPLETE' and d['ExecutionStatus'] == 'AVAILABLE'
    mods = []
    for ch in d['Changes']:
        r = ch['ResourceChange']; rid, typ, act = r['LogicalResourceId'], r['ResourceType'], r['Action']
        assert act == 'Modify', 'a resource would be %s: %s' % (act, rid)
        assert r.get('Replacement') in ('False', 'Conditional'), 'replacement of %s' % rid
        if typ == 'AWS::Lambda::Function':
            assert rid.startswith('Handler'), 'unreviewed modified resource: %s %s' % (typ, rid)
            assert r['Scope'] == ['Properties'] and all(x['Target']['Attribute'] == 'Properties' and x['Target']['Name'] == 'Environment' for x in r['Details']), 'only the Handler environment may change'
            mods.append(rid)
        else:
            assert typ in ('AWS::Lambda::Permission', 'AWS::ApiGatewayV2::Integration', 'AWS::Events::Rule') or (typ, rid) == SNS_DEPENDENT, 'unreviewed modified resource: %s %s' % (typ, rid)
    assert len(mods) == 1, 'expected exactly one modified Handler'


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    rd = lambda p: json.loads(pathlib.Path(p).read_text())
    if cmd == 'patch':
        new, key = patch_template(rd(sys.argv[2]), rd(sys.argv[3]), int(sys.argv[5]) if len(sys.argv) > 5 else None)
        pathlib.Path(sys.argv[4]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: production template changes Handler Code only (asset key %s); routes, environment, auth and IAM unchanged' % key)
    elif cmd == 'assets':
        d = pathlib.Path(sys.argv[2]); expected = json.loads((d / 'handler.before.json').read_text())['CodeSha256']
        assert base64.b64encode(hashlib.sha256((d / 'handler.before.zip').read_bytes()).digest()).decode() == expected, 'the rollback ZIP is not the live production code'
        got = js_hash(d / 'handler.release.zip')
        print('release index.js sha256: %s\nrollback index.js sha256: %s' % (got, js_hash(d / 'handler.before.zip')))
        assert got == sys.argv[3], 'the release code differs from the hash the owner recorded from the TEST capture'
        print('PASS: rollback ZIP is the live production code; release code equals the code accepted on TEST')
    elif cmd == 'deployed':
        assert js_hash(sys.argv[2]) == sys.argv[3], 'the deployed production Handler is not the accepted code'
        print('PASS: deployed production Handler matches the accepted code')
    elif cmd == 'changes':
        check_changes(rd(sys.argv[2])); print('PASS: Handler Code update only (four reviewed dynamic ARN dependents allowed); no Handler replacement')
    elif cmd == 'routes':
        n = len(route_keys(rd(sys.argv[2]))); assert n == int(sys.argv[3]), 'route count %d, expected %s' % (n, sys.argv[3]); print('PASS: %d routes' % n)
    elif cmd == 'switches':
        new, n = patch_switches(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), int(sys.argv[6]) if len(sys.argv) > 6 else None)
        pathlib.Path(sys.argv[5]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the switches-ON delta adds %d routes, the 5-minute rule and its permission, one identity-policy statement and three Handler variables; nothing is removed' % n)
    elif cmd == 'switch-changes':
        check_switch_changes(rd(sys.argv[2])); print('PASS: the change set adds only routes, the 5-minute rule and its permission, and modifies only the identity policy and the Handler environment')
    elif cmd == 'route-switch':
        new = route_delta(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), int(sys.argv[6]) if len(sys.argv) > 6 else None)
        pathlib.Path(sys.argv[5]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the switch adds exactly one API route (POST /v1/care-requests/{requestId}/decision); nothing else changes')
    elif cmd == 'route-switch-changes':
        check_route_changes(rd(sys.argv[2])); print('PASS: the change set adds exactly one API route and nothing else')
    elif cmd == 'family-switch':
        new = family_delta(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), int(sys.argv[6]) if len(sys.argv) > 6 else None)
        pathlib.Path(sys.argv[5]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the Parent Portal switches add exactly the %d reviewed API routes; nothing else changes' % len(FAMILY_ROUTES))
    elif cmd == 'sd-switch':
        new = sd_delta(rd(sys.argv[2]), rd(sys.argv[3]), rd(sys.argv[4]), int(sys.argv[6]) if len(sys.argv) > 6 else None)
        pathlib.Path(sys.argv[5]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: serviceDelivery (Owner-only mode) adds exactly the %d reviewed API routes and the one Handler variable SERVICE_DELIVERY_ACCESS=owner; nothing else changes' % len(SD_ROUTES))
    elif cmd == 'dm-deploy':
        new, key = dm_delta(rd(sys.argv[2]), rd(sys.argv[3]), int(sys.argv[5]) if len(sys.argv) > 5 else None)
        pathlib.Path(sys.argv[4]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the production template changes the Handler Code (asset key %s) and adds exactly the %d reviewed data management routes; nothing else' % (key, len(DM_ROUTES)))
    elif cmd == 'dm-changes':
        check_dm_changes(rd(sys.argv[2])); print('PASS: the change set adds exactly the %d reviewed routes and updates only the Handler Code' % len(DM_ROUTES))
    elif cmd == 'jan-deploy':
        new, key = jan_delta(rd(sys.argv[2]), rd(sys.argv[3]), int(sys.argv[5]) if len(sys.argv) > 5 else None)
        pathlib.Path(sys.argv[4]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: the production template changes the Handler Code (asset key %s) and adds exactly the %d reviewed January routes; nothing else' % (key, len(JAN_ROUTES)))
    elif cmd == 'jan-changes':
        check_dm_changes(rd(sys.argv[2]), JAN_ROUTES); print('PASS: the change set adds exactly the %d reviewed routes and updates only the Handler Code' % len(JAN_ROUTES))
    elif cmd == 'sd-access':
        new = sd_access_delta(rd(sys.argv[2]), sys.argv[3], int(sys.argv[5]) if len(sys.argv) > 5 else None)
        pathlib.Path(sys.argv[4]).write_text(json.dumps(new, indent=2) + '\n')
        print('PASS: only the Handler variable SERVICE_DELIVERY_ACCESS changes (owner -> %s); no route, code, IAM or other setting changes' % sys.argv[3])
    elif cmd == 'sd-access-changes':
        check_sd_access_changes(rd(sys.argv[2])); print('PASS: the change set modifies only the Handler environment')
    elif cmd == 'sd-switch-changes':
        check_sd_changes(rd(sys.argv[2])); print('PASS: the change set adds exactly the %d reviewed API routes and modifies only the Handler environment' % len(SD_ROUTES))
    elif cmd == 'family-switch-changes':
        check_family_changes(rd(sys.argv[2])); print('PASS: the change set adds exactly the %d reviewed API routes and nothing else' % len(FAMILY_ROUTES))
    elif cmd == 'equal':
        assert rd(sys.argv[2]) == rd(sys.argv[3]), 'templates differ'
    else:
        raise SystemExit('usage: patch LIVE TEST OUT [ROUTES] | assets DIR EXPECT_JS | deployed ZIP EXPECT_JS | changes FILE | routes T N | equal A B')
