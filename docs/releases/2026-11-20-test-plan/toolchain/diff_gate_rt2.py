#!/usr/bin/env python3
"""EXPECTED-ONLY gate for the TEST API stack at a Release Train 2 stage (same rules as diff_gate_0112.py, with a per-stage allow-list).
Read-only: compares two CloudFormation templates (JSON files) and exits 0 only if EVERY difference is on the allow-list. Talks to no AWS.

  python3 diff_gate_rt2.py --stage notifications --live LIVE.json --new NEW.json --expect off|on|post
      LIVE.json = `aws cloudformation get-template --stack-name Ogevia-prod-ServiceVerificationApi --template-stage Original --query TemplateBody --output json`
      NEW.json  = the synthesized Ogevia-prod-ServiceVerificationApi.template.json for the release commit (isolated TEST)
      --expect off   stage switch OFF: ONLY the code assets of the Handler* and IdentityHandler* functions may change; no route, rule or permission is added or removed
      --expect on    stage switch ON : the same code changes AND exactly the stage's additions (routes, schedule rule, its invoke permission) AND exactly the stage's
                     environment variables on the Handler. Nothing removed, nothing else changed.
      --expect post  after deployment: NO difference at all

Stages `stage8a` (homeLabels, 29 routes), `stage8b` (authorizationWorklist, 1 route), `stage8c` (signatureEmail, 1 route), `stage8d` (serviceAddresses, 4 routes), `stage8e` (caregiverSignIn, 9 routes, plus the identity function's one added IAM statement), `stage8i` (seriesDecisions, 2 routes, new Handler code, nothing else), `stage8h` (availabilityAttention: CODE ONLY, no route, no resource), `stage8g` (coverageReadiness, 4 routes, new Handler code, nothing else), `stage8f` (emailRecipient: no route, no code; the email function's allow-list gains ONE address at the end and its single ses:SendEmail statement gains that address's identity ARN): one per run, each after stage 7; use --expect off, then on, then post.
Stage `stage7` (after stage 6 is live): 3 routes (the readiness override approve, revoke and list), new Handler code, nothing else; use --expect off, then on, then post.
Stage `stage3` (after stage 2 is live): CODE ONLY (the exact-shift lookup rides on the existing GET /v1/open-shifts route as ?shiftId=). Use --expect off, then --expect post.
Stage `stage2` (after stage 1 is live): 9 routes (7 texting, 2 service location), Handler env SMS_MODE=mock and SERVICE_LOCATION=on, new code assets; no new resource of any other kind.
Stage `notifications` (email NOT configured: no email function, no SES permission, no sender):
  10 routes, one AWS::Events::Rule with rate(5 minutes), one AWS::Lambda::Permission named NotifySweepAllowEventRule*, Handler env COVER_ALERT_ADDRESS_RULES=on.
Everything else must be identical: every other resource, Parameters, Outputs, Conditions, Mappings, Rules, Transform, Description.
AWS::CDK::Metadata is ignored; the value of the `ogevia:deployment-status` tag is ignored (it carries the approval reference). Any other difference: exit 1 and the operator STOPS.
"""
import argparse, json, re, sys

ASSET_BUCKET = "cdk-hnb659fds-assets-300094796789-us-west-2"
SECTIONS = ["AWSTemplateFormatVersion", "Description", "Parameters", "Outputs", "Conditions", "Mappings", "Rules", "Transform"]
CODE_ONLY_PREFIXES = ("Handler", "IdentityHandler")
STAGES = {
    "stage9a": {   # January cleanup, CODE ONLY (before migrations 0170-0177): no route or resource
        "routes": set(),
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9b": {   # January switch cprTbReceived (0170): 1 route
        "routes": {"POST /v1/caregivers/{caregiverRecordId}/cpr-tb/received"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9c": {   # January switch officeAccess (0171, 0175): 4 routes
        "routes": {"GET /v1/office-access", "POST /v1/office-access/grants", "POST /v1/office-access/enforcement", "GET /v1/office-access/history"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9d": {   # January switch officeProfile (0172): 6 routes
        "routes": {"GET /v1/office-profile", "POST /v1/office-profile", "POST /v1/services/{serviceId}/offices", "GET /v1/caregivers/{caregiverRecordId}/travel-preference", "POST /v1/caregivers/{caregiverRecordId}/travel-preference", "GET /v1/caregivers/{caregiverRecordId}/cpr-tb/receipts"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9e": {   # January switch shiftExceptions (0173, 0174, 0176): 6 routes
        "routes": {"GET /v1/caregivers/{caregiverRecordId}/shift-exceptions", "POST /v1/caregivers/{caregiverRecordId}/shift-exceptions", "POST /v1/shift-exceptions/{exceptionId}/revoke", "GET /v1/shift-override", "POST /v1/shift-override/preview", "POST /v1/shift-override"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9f": {   # Switch assignmentRequests (0183, caregiver change requests): 3 routes
        "routes": {"GET /v1/assignment-change-requests", "POST /v1/assignment-change-requests", "POST /v1/assignment-change-requests/{requestId}/decision"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage9g": {   # Switch shiftSwap (0186, swap caregivers between shifts): 1 route
        "routes": {"POST /v1/shift-swaps"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage8o": {   # Release 2, bounce and complaint handling (migration 0134): NO route; new Handler code; the SES configuration set, its event destination, an encrypted SNS topic (key, alias, policy), the API's subscription and invoke permission, two SES reputation alarms; the email function gains its configuration-set variable and send permission; the Handler gains EMAIL_EVENTS_TOPIC_ARN. Nothing else.
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {}, "bounce": True,
    },
    "stage8a": {   # Release 2, homeLabels (NFC/QR visit verification, migration 0124): 29 routes and new Handler code; no schedule, permission or environment variable is added
        "routes": {"GET /v1/clients/{clientId}/service-locations", "GET /v1/home-labels", "GET /v1/home-labels/{labelId}/history", "GET /v1/shifts/{shiftId}/expected-locations", "GET /v1/verification-reports/{report}", "GET /v1/verification-settings", "GET /v1/visit-exceptions", "GET /v1/visit-exceptions/{exceptionId}/history", "POST /v1/clients/{clientId}/service-locations", "POST /v1/home-labels", "POST /v1/home-labels/assign", "POST /v1/home-labels/resolve", "POST /v1/home-labels/{labelId}/deactivate", "POST /v1/home-labels/{labelId}/link", "POST /v1/home-labels/{labelId}/replace", "POST /v1/label-punch", "POST /v1/label-punch/preview", "POST /v1/punch-corrections/{requestId}/decide", "POST /v1/services/{serviceId}/location-rule", "POST /v1/shifts/{shiftId}/location-override", "POST /v1/verification-settings", "POST /v1/visit-exceptions/{exceptionId}/resolve", "POST /v1/visit-punch", "POST /v1/visits/{visitId}/punch-corrections", "POST /v1/visits/{visitId}/sign", "POST /v1/visits/{visitId}/sign-later", "POST /v1/visits/{visitId}/signature-followup/delivery", "POST /v1/visits/{visitId}/signature-followup/owner", "POST /v1/visits/{visitId}/signature-session"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8b": {   # Release 2, authorizationWorklist (migration 0125): 1 route and new Handler code
        "routes": {"GET /v1/authorization-worklist"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8c": {   # Release 2, signatureEmail (uses the email function that is already live): 1 route and new Handler code
        "routes": {"POST /v1/visits/{visitId}/signature-link-email"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8n": {   # Release 2, operationsReadiness (no migration; composes existing functions): 1 route and new Handler code; no schedule, permission, variable or resource
        "routes": {"GET /v1/operations-readiness"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8m": {   # Release 2, importRollback (migration 0115): 2 routes and new Handler code
        "routes": {"GET /v1/imports", "POST /v1/imports/{batchId}/rollback"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8l": {   # Release 2, staffDuplicates (migrations 0106 and 0116): 5 routes and new Handler code
        "routes": {"GET /v1/staff/duplicates", "GET /v1/staff/merge-preview", "GET /v1/staff-merges", "POST /v1/staff-merges/{linkId}/undo", "POST /v1/staff/{profileId}/merge"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8q": {   # Release 2, careDecisions (migration 0138): 1 route (Approve/Reject a care request) and new Handler code; no schedule, permission, variable or resource
        "routes": {"POST /v1/care-requests/{requestId}/decision"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8s": {   # Release 2, familySigning (migrations 0141, 0142, 0143): 7 signed-in routes and new Handler code; no schedule, permission, variable or resource
        "routes": {"POST /v1/family-access/entitlements/{entitlementId}/details", "GET /v1/family/clients/{clientId}/visits/{visitId}/signing", "POST /v1/family/clients/{clientId}/visits/{visitId}/sign", "GET /v1/family/clients/{clientId}/signature-summary", "GET /v1/family-signing/settings", "POST /v1/family-signing/settings", "GET /v1/family-signing/unsigned"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8u": {   # Release 2, serviceDelivery (migrations 0145-0164): 17 signed-in routes (10, the three Concurrent Care routes and the four operational-override and care-report routes) and new Handler code; the Handler variable SERVICE_DELIVERY_ACCESS=owner (the owner pilot: any other value is refused); no schedule, permission or resource. Also used with --expect off/post for the code-only deploy with the switch OFF.
        "routes": {"POST /v1/visit-punch/unscheduled", "GET /v1/utilisation", "GET /v1/service-delivery", "GET /v1/service-concurrent-care", "POST /v1/services/{serviceId}/concurrent-care", "GET /v1/my-pickup-decisions", "POST /v1/visits/{visitId}/time-change", "GET /v1/visits/{visitId}/time-changes", "POST /v1/utilisation/settings", "POST /v1/utilisation/plans", "GET /v1/concurrent-care", "GET /v1/concurrent-care/hours", "POST /v1/concurrent-care/commands", "GET /v1/operational-overrides", "POST /v1/operational-overrides/commands", "GET /v1/care-reports", "POST /v1/care-reports/commands"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {"SERVICE_DELIVERY_ACCESS": "owner"},
    },
    "stage8za": {   # Release 2, billing review adjustments (0168) and the application cleanup on a TEST/production where serviceDelivery and dataManagement are ALREADY ON: CODE ONLY (no route; the billing-approval and billing-review routes take optional fields); new Handler code; SERVICE_DELIVERY_ACCESS keeps its value as for stage8z; no schedule, permission or other variable
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage8z": {   # Release 2, exception management (0165), caregiver employment status (0166) and permanent data management (0167) on a TEST/production where serviceDelivery is ALREADY ON: exactly the 12 new routes, new Handler code; SERVICE_DELIVERY_ACCESS keeps its value as for stage8y; no schedule, permission or resource.
        "routes": {"POST /v1/visit-exceptions/bulk-resolve", "GET /v1/caregiver-employment", "GET /v1/caregivers/{caregiverRecordId}/employment-status", "POST /v1/caregivers/{caregiverRecordId}/employment-status",
                   "POST /v1/shift-actions/bulk-cancel", "POST /v1/shift-actions/archive", "POST /v1/shift-actions/restore", "POST /v1/authorizations/{authorizationId}/void", "POST /v1/authorizations/{authorizationId}/restore",
                   "GET /v1/clients/{clientId}/closure-impact", "POST /v1/clients/{clientId}/close-service", "GET /v1/records-history"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage8y": {   # Release 2, operational overrides and care continuity increment on a TEST/production where serviceDelivery is ALREADY ON (migrations 0162-0164): exactly the 4 new routes (2 office, 2 caregiver), new Handler code; SERVICE_DELIVERY_ACCESS may keep or change its value as for stage8x; no schedule, permission or resource.
        "routes": {"GET /v1/operational-overrides", "POST /v1/operational-overrides/commands", "GET /v1/care-reports", "POST /v1/care-reports/commands"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage8x": {   # Release 2, Concurrent Care increment on a TEST/production where serviceDelivery is ALREADY ON (migration 0161): exactly the 3 Concurrent Care routes, new Handler code, and the Handler variable SERVICE_DELIVERY_ACCESS may change to the value given with --sd-access (owner by default); no schedule, permission or resource. Use --expect on, then post.
        "routes": {"GET /v1/concurrent-care", "GET /v1/concurrent-care/hours", "POST /v1/concurrent-care/commands"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {}, "env_set_var": "SERVICE_DELIVERY_ACCESS",
    },
    "stage8v": {   # Release 2, parentPortalOffice (migration 0157): 3 signed-in read-only routes and new Handler code; no schedule, permission, variable or resource
        "routes": {"GET /v1/family-office/parents", "GET /v1/family-office/responses", "GET /v1/family-office/activity"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8t": {   # Release 2, language (migration 0144): 2 signed-in routes and new Handler code; no schedule, permission, variable or resource
        "routes": {"GET /v1/me/language", "POST /v1/me/language"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8r": {   # Release 2, familyAccess (migrations 0139 and 0140): 16 signed-in routes and new Handler code; no schedule, permission, variable or resource
        "routes": {"GET /v1/family/me", "POST /v1/family/sticker", "GET /v1/family/clients/{clientId}/home", "GET /v1/family/clients/{clientId}/schedule", "GET /v1/family/clients/{clientId}/requests", "POST /v1/family/clients/{clientId}/requests/check", "POST /v1/family/clients/{clientId}/requests", "POST /v1/family/clients/{clientId}/requests/{requestId}/cancel", "GET /v1/family/clients/{clientId}/visits", "GET /v1/family/clients/{clientId}/notifications", "POST /v1/family/clients/{clientId}/notifications/read", "GET /v1/clients/{clientId}/family-access", "POST /v1/clients/{clientId}/family-access", "POST /v1/family-access/{representativeId}/resend", "POST /v1/family-access/entitlements/{entitlementId}/hours", "POST /v1/family-access/entitlements/{entitlementId}/revoke"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8p": {   # Release 2, familyPortal (migration 0135): CODE ONLY (family page data, permanent link, 8-hour request limit); no route, schedule, permission, variable or resource
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8w": {   # Release 2, closeRequest (migration 0159): CODE ONLY (the existing decision route accepts "close"; the web shows Close request); no route, schedule, permission, variable or resource
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8k": {   # Release 2, shiftLength (migration 0133): CODE ONLY (five routes accept confirmLongShift; the web sends it); no route, schedule, permission, variable or resource
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8j": {   # Release 2, dashboardOffice (migration 0132): CODE ONLY (the utilisation route accepts an optional location); no route, schedule, permission, variable or resource
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8i": {   # Release 2, seriesDecisions (migration 0131): 2 routes and new Handler code; no schedule, permission, variable or resource
        "routes": {"GET /v1/shift-series/decisions", "POST /v1/shift-series/{seriesId}/decisions"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8h": {   # Release 2, availabilityAttention (migration 0130): CODE ONLY (the attention route and the notification centre accept the new data); no route, schedule, permission, variable or resource
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8g": {   # Release 2, coverageReadiness (migration 0128): 4 routes and new Handler code (the 5-minute run records what blocks an open-shift alert); no schedule, permission or variable is added
        "routes": {"GET /v1/coverage-readiness", "POST /v1/coverage-readiness/scan", "POST /v1/coverage-readiness/settings", "GET /v1/coverage-readiness/reports"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage8f": {   # an extra approved recipient for the TEST email function: nothing else changes
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {}, "email_recipient": True,
    },
    "stage8e": {   # Release 2, caregiverSignIn (migration 0127): 9 routes, new Handler and IdentityHandler code, and EXACTLY one added statement in the identity function's IAM policy
        "routes": {"GET /v1/caregivers/{caregiverRecordId}/signin-summary", "POST /v1/caregivers/{caregiverRecordId}/contact/clear", "POST /v1/caregivers/{caregiverRecordId}/invitation/change",
                   "POST /v1/caregivers/{caregiverRecordId}/invitation/cancel", "POST /v1/caregivers/{caregiverRecordId}/signin-email/request", "POST /v1/caregivers/{caregiverRecordId}/signin-email/cancel",
                   "POST /v1/caregivers/{caregiverRecordId}/app-access/remove", "GET /v1/me/signin-email/{token}", "POST /v1/me/signin-email/{token}/confirm"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
        "identity_statement": {"Sid": "ReplaceUnusedInvitationsAndVerifiedEmails", "Effect": "Allow", "Action": ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminUpdateUserAttributes"]},
    },
    "stage8d": {   # Release 2, serviceAddresses (migration 0126): 4 routes and new Handler code
        "routes": {"GET /v1/clients/{clientId}/service-addresses", "GET /v1/clients/{clientId}/service-addresses/history", "POST /v1/service-locations/{serviceLocationId}/state", "POST /v1/service-locations/{serviceLocationId}/delete"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage7": {   # admin override of a CPR/TB readiness block (0123): 3 routes behind readinessOverrides and new Handler code; no schedule, permission or environment variable is added
        "routes": {"GET /v1/readiness-overrides", "POST /v1/caregivers/{caregiverRecordId}/readiness-override", "POST /v1/readiness-overrides/{overrideId}/revoke"},
        "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage3": {   # the alert card and the exact-shift page: migration 0120 and new Handler code ONLY. No route, schedule, permission or environment variable is added: --expect off (code only) and --expect post
        "routes": set(), "schedules": set(), "permission_prefixes": (), "handler_env": {},
    },
    "stage2": {   # open-shift texting (mock sender) and the client service location; the notification schedule and permission from stage 1 are already live
        "routes": {
            "GET /v1/sms-settings", "POST /v1/sms-settings", "GET /v1/my-sms", "POST /v1/my-sms", "GET /v1/sms-oncall", "POST /v1/sms-oncall", "GET /v1/sms-history",
            "GET /v1/clients/{clientId}/service-location", "POST /v1/clients/{clientId}/service-location",
        },
        "schedules": set(),
        "permission_prefixes": (),
        "handler_env": {"SMS_MODE": "mock", "SERVICE_LOCATION": "on"},
    },
    "notifications": {
        "routes": {
            "GET /v1/cover-notification-history", "GET /v1/cover-notification-settings", "GET /v1/cover-office-audiences", "GET /v1/notification-center",
            "GET /v1/notification-preferences", "POST /v1/cover-notification-settings", "POST /v1/notification-center/mark", "POST /v1/notification-preferences",
            "POST /v1/offices/{officeId}/cover-audience", "POST /v1/shifts/{shiftId}/notify-cover",
        },
        "schedules": {"rate(5 minutes)"},
        "permission_prefixes": ("NotifySweepAllowEventRule",),
        "handler_env": {"COVER_ALERT_ADDRESS_RULES": "on"},
    },
}


def norm(x):
    if isinstance(x, dict):
        return {k: ("<APPROVAL>" if k == "ogevia:deployment-status" else norm(v)) for k, v in x.items()}
    if isinstance(x, list):
        out = [norm(i) for i in x]
        if out and all(isinstance(i, dict) and "Key" in i for i in out):
            for i in out:
                if i.get("Key") == "ogevia:deployment-status" and "Value" in i:
                    i["Value"] = "<APPROVAL>"
            out.sort(key=lambda i: json.dumps(i, sort_keys=True))
        return out
    return x


def load(path):
    with open(path) as fh:
        t = json.load(fh)
    if isinstance(t, dict) and "TemplateBody" in t:
        t = t["TemplateBody"]
    if not isinstance(t, dict) or not isinstance(t.get("Resources"), dict):
        raise ValueError("%s is not a CloudFormation template" % path)
    return t


def strip_code(d):
    d = json.loads(json.dumps(d))
    d.get("Properties", {}).get("Code", {}).pop("S3Key", None)
    d.get("Properties", {}).get("Code", {}).pop("S3Bucket", None)
    d.get("Metadata", {}).pop("aws:asset:path", None)
    if not d.get("Metadata"):
        d.pop("Metadata", None)
    return d


def identity_policy_only_adds(live, new, want):
    """True only when the new identity policy equals the live one plus exactly ONE statement: the stage's Sid, Allow, the two named actions, on the SAME single resource the other Cognito statements use."""
    lp, np_ = json.loads(json.dumps(live.get("Properties", {}))), json.loads(json.dumps(new.get("Properties", {})))
    ls, ns = lp.get("PolicyDocument", {}).get("Statement", []), np_.get("PolicyDocument", {}).get("Statement", [])
    if len(ns) != len(ls) + 1:
        return False
    added = [x for x in ns if x not in ls]
    if len(added) != 1:
        return False
    a = added[0]
    cognito_resources = [x.get("Resource") for x in ls if x.get("Sid") == "SwitchSignInsOnOff"]
    if not (a.get("Sid") == want["Sid"] and a.get("Effect") == want["Effect"] and sorted(a.get("Action", [])) == sorted(want["Action"]) and cognito_resources and a.get("Resource") == cognito_resources[0]):
        return False
    lp["PolicyDocument"]["Statement"], np_["PolicyDocument"]["Statement"] = [], []
    return norm(lp) == norm(np_)


IDENTITY_ARN_RE = re.compile(r"^arn:aws:ses:us-west-2:300094796789:identity/[A-Za-z0-9.@_+%-]+$")
ADDR_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def email_recipient_function_ok(live, new):
    lv = ((live.get("Properties") or {}).get("Environment") or {}).get("Variables", {}); nv = ((new.get("Properties") or {}).get("Environment") or {}).get("Variables", {})
    la = [x for x in str(lv.get("SES_ALLOWED_RECIPIENTS", "")).split(",") if x]; na = [x for x in str(nv.get("SES_ALLOWED_RECIPIENTS", "")).split(",") if x]
    if not (la and len(na) == len(la) + 1 and na[:-1] == la and ADDR_RE.match(na[-1]) and na[-1].lower() not in [x.lower() for x in la]):
        return False
    same = json.loads(json.dumps(new)); same["Properties"]["Environment"]["Variables"]["SES_ALLOWED_RECIPIENTS"] = lv.get("SES_ALLOWED_RECIPIENTS")
    return norm(same) == norm(live)


def email_recipient_policy_ok(live, new):
    ls = live["Properties"]["PolicyDocument"]["Statement"]; ns = new["Properties"]["PolicyDocument"]["Statement"]
    if len(ls) != len(ns):
        return False
    grew = 0
    for a, b in zip(ls, ns):
        if a.get("Sid") == "SendFromOneIdentity" and b.get("Sid") == "SendFromOneIdentity":
            ra = a["Resource"] if isinstance(a["Resource"], list) else [a["Resource"]]; rb = b["Resource"] if isinstance(b["Resource"], list) else [b["Resource"]]
            gained = [x for x in rb if x not in ra]
            ra_ = json.loads(json.dumps(a)); rb_ = json.loads(json.dumps(b)); ra_.pop("Resource"); rb_.pop("Resource")
            if not (len(rb) == len(ra) + 1 and all(x in rb for x in ra) and len(gained) == 1 and isinstance(gained[0], str) and IDENTITY_ARN_RE.match(gained[0]) and ra_ == rb_ and a.get("Action") == "ses:SendEmail"):
                return False
            grew += 1
        elif a != b:
            return False
    same = json.loads(json.dumps(new)); same["Properties"]["PolicyDocument"]["Statement"] = ls
    return grew == 1 and norm(same) == norm(live)


BOUNCE_ADDED = {"AWS::KMS::Key": 1, "AWS::KMS::Alias": 1, "AWS::SNS::Topic": 1, "AWS::SNS::TopicPolicy": 1, "AWS::SNS::Subscription": 1, "AWS::SES::ConfigurationSet": 1,
                "AWS::SES::ConfigurationSetEventDestination": 1, "AWS::CloudWatch::Alarm": 2, "AWS::Lambda::Permission": 1}
CONFIG_SET_ARN_RE = re.compile(r"^arn:aws:ses:[a-z0-9-]+:\d{12}:configuration-set/Ogevia-[a-z]+-Email$")


def bounce_added_ok(r):
    """Detail checks on a resource added by the bounce stage (the type counts are checked by the caller)."""
    t = r.get("Type"); p = r.get("Properties") or {}
    if t == "AWS::SNS::Topic":
        return "KmsMasterKeyId" in p
    if t == "AWS::KMS::Key":
        return p.get("EnableKeyRotation") is True
    if t == "AWS::SNS::Subscription":
        return p.get("Protocol") == "lambda"
    if t == "AWS::Lambda::Permission":
        return p.get("Principal") == "sns.amazonaws.com" and p.get("Action") == "lambda:InvokeFunction"
    if t == "AWS::SES::ConfigurationSetEventDestination":
        d = p.get("EventDestination") or {}
        return d.get("Enabled") is True and sorted(d.get("MatchingEventTypes") or []) == ["bounce", "complaint", "reject"] and set(d) <= {"Name", "Enabled", "MatchingEventTypes", "SnsDestination"} and "SnsDestination" in d
    if t == "AWS::CloudWatch::Alarm":
        return p.get("Namespace") == "AWS/SES" and str(p.get("MetricName", "")).startswith("Reputation.") and not p.get("AlarmActions")
    return True


def bounce_function_ok(live, new):
    """EmailHandler: gains exactly SES_CONFIGURATION_SET (a name, no ARN); nothing else."""
    lv = ((live.get("Properties") or {}).get("Environment") or {}).get("Variables", {}); nv = ((new.get("Properties") or {}).get("Environment") or {}).get("Variables", {})
    if not (set(nv) - set(lv) == {"SES_CONFIGURATION_SET"} and set(lv) <= set(nv) and all(nv[a] == lv[a] for a in lv)):
        return False
    if not re.match(r"^Ogevia-[a-z]+-Email$", str(nv["SES_CONFIGURATION_SET"])):
        return False
    same = json.loads(json.dumps(new)); del same["Properties"]["Environment"]["Variables"]["SES_CONFIGURATION_SET"]
    return norm(same) == norm(live)


def bounce_policy_ok(live, new):
    """EmailPolicy: its single SES send statement gains exactly ONE configuration-set ARN (any order); nothing else."""
    ls = live["Properties"]["PolicyDocument"]["Statement"]; ns = new["Properties"]["PolicyDocument"]["Statement"]
    if len(ls) != len(ns):
        return False
    grew = 0
    for a, b in zip(ls, ns):
        if a.get("Sid") == "SendFromOneIdentity" and b.get("Sid") == "SendFromOneIdentity":
            ra = a["Resource"] if isinstance(a["Resource"], list) else [a["Resource"]]; rb = b["Resource"] if isinstance(b["Resource"], list) else [b["Resource"]]
            gained = [x for x in rb if x not in ra]
            a_ = json.loads(json.dumps(a)); b_ = json.loads(json.dumps(b)); a_.pop("Resource"); b_.pop("Resource")
            if not (len(rb) == len(ra) + 1 and all(x in rb for x in ra) and len(gained) == 1 and isinstance(gained[0], str) and CONFIG_SET_ARN_RE.match(gained[0]) and a_ == b_ and a.get("Action") == "ses:SendEmail"):
                return False
            grew += 1
        elif a != b:
            return False
    same = json.loads(json.dumps(new)); same["Properties"]["PolicyDocument"]["Statement"] = ls
    return grew == 1 and norm(same) == norm(live)


SD_ACCESS = "owner"   # the value stage8x expects for SERVICE_DELIVERY_ACCESS in the new Handler (set by --sd-access)


def compare(live, new, expect, stage):
    st = STAGES[stage]
    bad = []
    for s in SECTIONS:
        if norm(live.get(s)) != norm(new.get(s)):
            bad.append("section %s differs" % s)
    lr = {k: v for k, v in live["Resources"].items() if v.get("Type") != "AWS::CDK::Metadata"}
    nr = {k: v for k, v in new["Resources"].items() if v.get("Type") != "AWS::CDK::Metadata"}
    for k in sorted(set(lr) - set(nr)):
        bad.append("REMOVED resource %s (%s)" % (k, lr[k].get("Type")))
    routes, rules, perms = set(), set(), []
    bounce_got = {}; topic_keys = []
    for k in sorted(set(nr) - set(lr)):
        r = nr[k]; p = r.get("Properties") or {}; t = r.get("Type")
        if expect == "on" and st.get("bounce") and t in BOUNCE_ADDED and k.startswith(("Email", "SesBounce", "SesComplaint", "HandlerAllowInvoke", "HandlerEmailEvents")) and bounce_added_ok(r):
            bounce_got[t] = bounce_got.get(t, 0) + 1
            if t == "AWS::SNS::Topic":
                topic_keys.append(k)
        elif expect == "on" and t == "AWS::ApiGatewayV2::Route" and p.get("RouteKey") in st["routes"]:
            routes.add(p["RouteKey"])
        elif expect == "on" and t == "AWS::Events::Rule" and p.get("ScheduleExpression") in st["schedules"]:
            rules.add(p["ScheduleExpression"])
        elif expect == "on" and t == "AWS::Lambda::Permission" and k.startswith(st["permission_prefixes"]):
            perms.append(k)
        else:
            bad.append("UNEXPECTED added resource %s (%s %s)" % (k, t, p.get("RouteKey") or p.get("ScheduleExpression") or ""))
    if expect == "on":
        if routes != st["routes"]:
            bad.append("expected the %d routes of this stage; missing: %s" % (len(st["routes"]), sorted(st["routes"] - routes)))
        if rules != st["schedules"]:
            bad.append("expected exactly the schedule rule(s) %s" % sorted(st["schedules"]))
        if len(perms) != len(st["permission_prefixes"]):
            bad.append("expected exactly %d schedule invoke permission(s), found %d" % (len(st["permission_prefixes"]), len(perms)))
    changed = []
    email_seen = set()
    env_added = {}
    for k in sorted(set(lr) & set(nr)):
        l, n = norm(lr[k]), norm(nr[k])
        if l == n:
            continue
        if expect == "on" and st.get("email_recipient"):
            if lr[k].get("Type") == "AWS::Lambda::Function" and k.startswith("EmailHandler") and email_recipient_function_ok(lr[k], nr[k]):
                email_seen.add("allow-list"); continue
            if lr[k].get("Type") == "AWS::IAM::ManagedPolicy" and k.startswith("EmailPolicy") and email_recipient_policy_ok(lr[k], nr[k]):
                email_seen.add("permission"); continue
        if expect == "on" and st.get("bounce"):
            if lr[k].get("Type") == "AWS::Lambda::Function" and k.startswith("EmailHandler") and bounce_function_ok(lr[k], nr[k]):
                email_seen.add("config-set variable"); continue
            if lr[k].get("Type") == "AWS::IAM::ManagedPolicy" and k.startswith("EmailPolicy") and bounce_policy_ok(lr[k], nr[k]):
                email_seen.add("config-set permission"); continue
        if expect == "on" and st.get("identity_statement") and lr[k].get("Type") == "AWS::IAM::ManagedPolicy" and k.startswith("IdentityPolicy"):
            if identity_policy_only_adds(lr[k], nr[k], st["identity_statement"]):
                changed.append(k)
                continue
        if lr[k].get("Type") == "AWS::Lambda::Function" and k.startswith(CODE_ONLY_PREFIXES):
            l2, n2 = strip_code(l), strip_code(n)
            if k.startswith("Handler") and expect == "on":
                lv = (l2.get("Properties", {}).get("Environment") or {}).get("Variables", {})
                nv = (n2.get("Properties", {}).get("Environment") or {}).get("Variables", {})
                added = {a: nv[a] for a in nv if a not in lv}
                if st.get("bounce"):   # exactly one new variable: the topic's ARN, as a reference to the topic added in this change
                    ok_b = set(added) == {"EMAIL_EVENTS_TOPIC_ARN"} and len(topic_keys) == 1 and added["EMAIL_EVENTS_TOPIC_ARN"] == {"Ref": topic_keys[0]}
                    added = {} if ok_b else {"?": "unexpected"}
                    if ok_b:
                        added = {"EMAIL_EVENTS_TOPIC_ARN": "(topic)"}
                        n2["Properties"]["Environment"]["Variables"] = {a: nv[a] for a in nv if a != "EMAIL_EVENTS_TOPIC_ARN"}
                        env_added[k] = added
                elif st.get("env_set_var"):   # stage8x: the variable may keep or change its value to exactly SD_ACCESS; no other variable may differ
                    var = st["env_set_var"]
                    same = {a: v for a, v in lv.items() if a != var} == {a: v for a, v in nv.items() if a != var}
                    if same and nv.get(var) == SD_ACCESS and var in lv:
                        env_added[k] = {var: SD_ACCESS}
                        n2["Properties"]["Environment"]["Variables"] = lv
                elif added == st["handler_env"] and all(nv.get(a) == lv.get(a) for a in lv) and len(nv) == len(lv) + len(added):
                    env_added[k] = added
                    n2["Properties"]["Environment"]["Variables"] = lv
            if l2 == n2 and nr[k].get("Properties", {}).get("Code", {}).get("S3Bucket") == ASSET_BUCKET:
                changed.append(k)
                continue
        bad.append("CHANGED resource %s (%s)" % (k, lr[k].get("Type")))
    # the Handler environment is checked whenever the Handler differs from live (or this stage adds variables); a Handler identical to live (an earlier switch of the same release already deployed this code) has nothing to check
    if expect == "on" and (st["handler_env"] or changed) and not env_added:
        bad.append("expected the Handler environment to gain exactly %s" % st["handler_env"])
    if expect == "on" and st.get("bounce"):
        if bounce_got != BOUNCE_ADDED:
            bad.append("expected exactly the bounce-handling resources %s; found %s" % (BOUNCE_ADDED, bounce_got))
        if email_seen != {"config-set variable", "config-set permission"}:
            bad.append("expected BOTH the email function's configuration-set variable and send permission to be added; saw %s" % sorted(email_seen))
    if expect == "on" and st.get("email_recipient") and email_seen != {"allow-list", "permission"}:
        bad.append("expected BOTH the allow-list address and the send-permission identity to be added; saw %s" % sorted(email_seen))
    if expect == "post" and (changed or set(nr) - set(lr)):
        bad.append("expected NO difference after deployment, but the templates still differ")
    return bad, routes, changed, env_added


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", required=True, choices=sorted(STAGES))
    ap.add_argument("--live", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--expect", choices=["off", "on", "post"], required=True)
    ap.add_argument("--sd-access", choices=["owner", "management", "all"], default="owner")
    a = ap.parse_args()
    global SD_ACCESS
    SD_ACCESS = a.sd_access
    bad, routes, changed, env = compare(load(a.live), load(a.new), a.expect, a.stage)
    print("routes added: %d %s" % (len(routes), sorted(routes) if routes else ""))
    print("function code assets changed: %s" % (", ".join(changed) or "no"))
    print("Handler environment added: %s" % (json.dumps(env) if env else "no"))
    if bad:
        print("EXPECTED-ONLY: NO")
        for b in bad:
            print("  VIOLATION", b)
        return 1
    print("EXPECTED-ONLY: YES (%s, %s)" % (a.stage, a.expect))
    return 0


if __name__ == "__main__":
    sys.exit(main())
