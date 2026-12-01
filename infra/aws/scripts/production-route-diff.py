#!/usr/bin/env python3
"""Read-only: diff the LIVE production API route list against the routes the repository synthesizes for env=prd (config unchanged). No AWS calls.
  production-route-diff.py LIVE_ROUTES.json SYNTH_TEMPLATE.json
LIVE_ROUTES.json = `aws apigatewayv2 get-routes --api-id <id> --query 'Items[].RouteKey' --output json` (route keys only).
SYNTH_TEMPLATE.json = the Ogevia-prd-ServiceVerificationApi.template.json from `cdk synth ... -c env=prd -c mode=plan`.
Prints each side's count and the routes only on one side; exit 0 always (it is a report). The reviewed expectation is: 6 routes only in LIVE (the liveTestRepairs routes) and none only in the synthesis."""
import json, sys
live = set(json.load(open(sys.argv[1])))
t = json.load(open(sys.argv[2]))
synth = {r['Properties']['RouteKey'] for r in t['Resources'].values() if r['Type'] == 'AWS::ApiGatewayV2::Route'}
live.discard('$default')
print('live routes: %d   synthesized routes: %d' % (len(live), len(synth)))
print('only in LIVE (%d):' % len(live - synth)); [print('  ' + k) for k in sorted(live - synth)]
print('only in the SYNTHESIS (%d):' % len(synth - live)); [print('  ' + k) for k in sorted(synth - live)]
