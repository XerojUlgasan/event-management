import { AwsClient } from "aws4fetch";
import { isIPv4 } from "node:net";
import { config } from "../env.js";

const localS3Path = "/cdn-cgi/local/r2/s3";

function isLocalR2Endpoint(url: URL) {
  const host = url.hostname;

  return (
    url.protocol === "http:" &&
    url.port !== "" &&
    url.pathname === localS3Path &&
    isIPv4(host) &&
    (host === "127.0.0.1" ||
      /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(host))
  );
}

export function getR2Storage() {
  const endpoint = config.S3_API_URL?.trim();
  const accessKeyId = config.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = config.R2_SECRET_ACCESS_KEY?.trim();
  const prefix = config.R2_OBJECT_PREFIX?.trim();
  const bucket = config.R2_BUCKET_NAME?.trim();

  if (!endpoint || !accessKeyId || !secretAccessKey)
    throw new Error(
      "R2 storage requires S3_API_URL, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY",
    );

  if (!bucket) throw new Error("R2 storage requires R2_BUCKET_NAME");

  const url = URL.parse(endpoint);
  const local = url !== null && isLocalR2Endpoint(url);

  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!local &&
      (url.protocol !== "https:" ||
        !url.hostname.endsWith(".r2.cloudflarestorage.com") ||
        url.port ||
        url.pathname !== "/"))
  )
    throw new Error(
      "S3_API_URL must be the HTTPS R2 account endpoint without a bucket path or the local Wrangler S3 endpoint",
    );

  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
    throw new Error("Invalid R2 bucket name");

  if (prefix && !/^[\w-]+(?:\/[\w-]+)*$/.test(prefix))
    throw new Error("Invalid R2 object prefix");

  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    region: "auto",
    service: "s3",
  });
  const signingBase = local
    ? `http://127.0.0.1:${url.port}${localS3Path}`
    : url.origin;

  return {
    async request(key: string, init: RequestInit) {
      const path = [bucket, ...(prefix ? prefix.split("/") : []), ...key.split("/")]
        .map(encodeURIComponent)
        .join("/");
      const request = await client.sign(`${signingBase}/${path}`, {
        ...init,
        redirect: "error",
      });

      // The Docker relay presents Wrangler with the loopback host we signed.
      if (local && url.hostname !== "127.0.0.1")
        return fetch(`${url.origin}${localS3Path}/${path}`, {
          ...init,
          headers: request.headers,
          redirect: "error",
        });

      return fetch(request);
    },
  };
}
