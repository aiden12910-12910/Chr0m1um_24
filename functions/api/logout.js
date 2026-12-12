import {clearCookie,SESSION_COOKIE} from "../_lib/auth.js";
export async function onRequestPost() {
  return Response.json({ok:true},{headers:{"Set-Cookie":clearCookie(SESSION_COOKIE),"Cache-Control":"no-store"}});
}
