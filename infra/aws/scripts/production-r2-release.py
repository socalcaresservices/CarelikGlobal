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
    elif cmd == 'equal':
        assert rd(sys.argv[2]) == rd(sys.argv[3]), 'templates differ'
    else:
        raise SystemExit('usage: patch LIVE TEST OUT [ROUTES] | assets DIR EXPECT_JS | deployed ZIP EXPECT_JS | changes FILE | routes T N | equal A B')
