import {
  LOGIN_PATH,
  loginContinuationCookie,
} from "../../navigation/login-continuation.ts";

export function loginRedirect(url: URL, next: string) {
  const response = new Response(null, {
    status: 302,
    headers: {
      Location: LOGIN_PATH,
      "Cache-Control": "private, no-store",
    },
  });

  response.headers.append(
    "Set-Cookie",
    loginContinuationCookie(next, url.protocol === "https:"),
  );

  return response;
}
