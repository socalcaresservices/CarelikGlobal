import type { AwsApiClient } from "@/lib/aws-api";

/** The API handed to the Parent Portal screens in an Owner/Management preview (0157): GET only, every call carrying the preview parameter; each write is refused before it leaves the browser. The server refuses them as well. */
export function readOnlyPreviewApi(api: AwsApiClient, representativeId: string): AwsApiClient {
  const withParam = (path: string) => `${path}${path.includes("?") ? "&" : "?"}previewRepresentative=${encodeURIComponent(representativeId)}`;
  const refuse = () => Promise.reject(new Error("This is a read-only preview."));
  return new Proxy(api, {
    get(target, prop, receiver) {
      if (prop === "get") return (path: string, ...rest: unknown[]) => (target.get as (p: string, ...r: unknown[]) => Promise<unknown>)(withParam(path), ...rest);
      if (prop === "post" || prop === "put" || prop === "patch" || prop === "delete") return refuse;
      return Reflect.get(target, prop, receiver);
    },
  });
}
