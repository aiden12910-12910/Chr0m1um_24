import {currentSession} from "../_lib/auth.js";
export async function onRequestGet({request,env}) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return Response.json({ok:false,configured:false,user:null},{status:503,headers:{"Cache-Control":"no-store"}});
  const user=await currentSession(request,env);
  return Response.json({ok:true,configured:true,authenticated:!!user,user},{headers:{"Cache-Control":"no-store"}});
}
