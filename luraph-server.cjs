#!/usr/bin/env node
"use strict";
const http = require("node:http"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const HOST="127.0.0.1", PORT=Number(process.env.LURAPH_PORT||4179), MAX=5*1024*1024, TIMEOUT=10*60*1000;
const ENGINE=path.join(__dirname,"luraph-engine"), ENTRY=path.join(ENGINE,"deob.js");
function send(res,status,data){res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(data));}
function readJson(req){return new Promise((resolve,reject)=>{let body="";req.on("data",c=>{body+=c;if(Buffer.byteLength(body)>MAX+1024){reject(Object.assign(new Error("Request too large (5 MB max source)."),{status:413}));req.destroy();}});req.on("end",()=>{try{resolve(JSON.parse(body));}catch{reject(Object.assign(new Error("Malformed JSON."),{status:400}));}});req.on("error",reject);});}
function run(input,output){return new Promise((resolve,reject)=>{const child=spawn(process.execPath,[ENTRY,input,"-o",output,"--timeout","90"],{cwd:ENGINE,shell:false,windowsHide:true,env:{...process.env}});let stdout="",stderr="";child.stdout.on("data",d=>stdout+=d);child.stderr.on("data",d=>stderr+=d);const timer=setTimeout(()=>{child.kill("SIGKILL");reject(new Error("Luraph engine exceeded 10-minute server limit."));},TIMEOUT);child.on("error",e=>{clearTimeout(timer);reject(e);});child.on("close",code=>{clearTimeout(timer);if(code!==0)return reject(new Error([`Engine exited code ${code}.`,stderr,stdout].filter(Boolean).join("\\n").slice(-12000)));if(!fs.existsSync(output))return reject(new Error("Engine finished without output.\\n"+stderr.slice(-8000)));resolve({code:fs.readFileSync(output,"utf8"),notes:[stdout,stderr].filter(Boolean).join("\\n").split(/\\r?\\n/).filter(Boolean).slice(-80)});});});}

const GHIDRA=path.join(__dirname,"luau-ghidra","engines");
const GHIDRA_ENGINES={
  luraph151:{dir:"Luraph-v15.1-Deobfuscator",runtime:process.execPath,entry:"deob.js",args:(i,o)=>[i,"-o",o,"--timeout","90"]},
  caomod:{dir:"CaoMod-Luraph-Deobfuscator",runtime:process.execPath,entry:"deob.js",args:(i,o)=>[i,"-o",o,"--timeout","90"]},
  luaobf:{dir:"LuaObfuscator-Deobfuscator",runtime:process.env.PYTHON_BIN|| (process.platform==="win32"?"py":"python3"),entry:"cli.py",args:(i,o)=>[i,o]},
  moonsec:{dir:"MoonSec-Deobfuscator",runtime:process.execPath,entry:"cli.cjs",args:(i,o)=>[i,o]}
};
function chooseGhidraEngine(source,requested){
  if(requested && requested!=="auto") return requested;
  if(/luaobfuscator|OBFUSCATE\s*V?1|CHAOTIC\s*(GOOD|EVIL)/i.test(source)) return "luaobf";
  if(/MoonSec|moonsec/i.test(source)) return "moonsec";
  if(/LPH_|lura\.ph/i.test(source)) return "luraph151";
  throw Object.assign(new Error("LuauGhidra could not identify a supported protector. Select a specific engine or use Prometheus/Luraph for other formats."),{status:422});
}
function runGhidra(engineId,input,output){
  return new Promise((resolve,reject)=>{
    const engine=GHIDRA_ENGINES[engineId];
    if(!engine) return reject(new Error("Unknown LuauGhidra engine."));
    const cwd=path.join(GHIDRA,engine.dir), entry=path.join(cwd,engine.entry);
    if(!fs.existsSync(entry)) return reject(new Error(`LuauGhidra engine files are missing: ${engine.dir}`));
    const runtimeName=process.platform==="win32"?"luau.exe":"luau";
    const localRuntime=fs.existsSync(path.join(cwd,"bin",runtimeName));
    const pathRuntime=(process.env.PATH||"").split(path.delimiter).some(dir=>fs.existsSync(path.join(dir,runtimeName)));
    if(engineId==="moonsec" && !fs.existsSync(path.join(cwd,"node_modules")))
      return reject(new Error("MoonSec dependencies are not installed. Run npm ci inside luau-ghidra/engines/MoonSec-Deobfuscator, then retry."));
    if(engineId==="luraph151" && !localRuntime && !pathRuntime)
      return reject(new Error(`LuauGhidra ${engineId} needs its patched Luau runtime. Run python build_luau.py inside ${engine.dir} with git, CMake and a C++ compiler, then retry.`));
    if(engineId==="caomod" && process.platform!=="win32" && !localRuntime && !pathRuntime)
      return reject(new Error(`LuauGhidra ${engineId} needs the Luau runtime. Run python build_luau.py inside ${engine.dir} with git, CMake and a C++ compiler, then retry.`));
    const child=spawn(engine.runtime,[entry,...engine.args(input,output)],{cwd,shell:false,windowsHide:true,env:{...process.env}});
    let stdout="",stderr="";
    child.stdout.on("data",d=>stdout+=d); child.stderr.on("data",d=>stderr+=d);
    const timer=setTimeout(()=>{child.kill("SIGKILL");reject(new Error("LuauGhidra engine exceeded the 10-minute server limit."));},TIMEOUT);
    child.on("error",e=>{clearTimeout(timer);reject(e);});
    child.on("close",code=>{
      clearTimeout(timer);
      const warningExit=engineId==="luaobf"&&code===3;
      if(code!==0&&!warningExit) return reject(new Error([`LuauGhidra ${engineId} exited with code ${code}.`,stderr,stdout].filter(Boolean).join("\n").slice(-12000)));
      if(!fs.existsSync(output)||!fs.statSync(output).size) return reject(new Error("LuauGhidra finished without producing output.\n"+stderr.slice(-8000)));
      resolve({engine:engineId,code:fs.readFileSync(output,"utf8"),notes:[stdout,stderr].filter(Boolean).join("\n").split(/\r?\n/).filter(Boolean).slice(-80)});
    });
  });
}
http.createServer(async(req,res)=>{if(req.method==="GET"&&req.url==="/api/health")return send(res,200,{ok:true,engine:"Luraph + LuauGhidra"});if(req.method!=="POST"||!["/api/luraph","/api/luau-ghidra"].includes(req.url))return send(res,404,{ok:false,error:"Not found"});let temp;try{const data=await readJson(req);if(typeof data.source!=="string"||!data.source.trim())return send(res,400,{ok:false,error:"Source must be non-empty."});if(Buffer.byteLength(data.source)>MAX)return send(res,413,{ok:false,error:"Input too large (5 MB maximum)."});temp=fs.mkdtempSync(path.join(os.tmpdir(),"luraph-deob-"));const input=path.join(temp,"input.lua"),output=path.join(temp,"output.luau");fs.writeFileSync(input,data.source,"utf8");if(req.url==="/api/luau-ghidra"){const engine=chooseGhidraEngine(data.source,data.engine||"auto");const result=await runGhidra(engine,input,output);return send(res,200,{ok:true,engine:result.engine,code:result.code,notes:result.notes,warnings:[]});}const result=await run(input,output);return send(res,200,{ok:true,code:result.code,notes:result.notes,warnings:[]});}catch(e){return send(res,e.status||500,{ok:false,error:e.message||String(e)});}finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}}).listen(PORT,HOST,()=>console.log(`Luraph API at http://${HOST}:${PORT}`));
