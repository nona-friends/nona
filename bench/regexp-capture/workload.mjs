// Source generation only: the original workload remains the end-to-end oracle.
export const expectedCheck = 124766569;
export const pattern = String.raw`took (\d+)ms`;

export function subjectSource(original) {
    const boundary = "let check = log.length;";
    if (original.split(boundary).length !== 2)
        throw new Error("Unknown log-scan subject boundary");
    return original.slice(0, original.indexOf(boundary));
}

export function endToEndSource(original) {
    // Same body and loop, with a same-process warm-up excluded by lastJson.
    return `function logScan(){\n${original}\n}\nlogScan();logScan();\n`;
}

export function focusedSource(original, vmSource = null) {
    const diagnostic = vmSource !== null;
    return `${subjectSource(original)}
if (Number(process.env.SCALE)!==1) throw new Error('SCALE must be 1');
${diagnostic ? `const vm=${vmSource};` : ""}
function scan(capturing,mode){
  const p=capturing?${JSON.stringify(pattern)}:${JSON.stringify(String.raw`took \d+ms`)};
  ${diagnostic ? "vm.diagnostics.setSearchMode(mode);" : ""}
  const re=new RegExp(p,'g'); let total=0,count=0,m;
  while((m=${diagnostic ? "vm.exec(re,log,re.lastIndex,false,p,'g')" : "re.exec(log)"})!==null){
    total+=Number(capturing?m[1]:m[0].slice(5,-2));count++;
  }
  return {total:total,matches:count,lastIndex:re.lastIndex};
}
const modes=${JSON.stringify(diagnostic ? ["production", "first-unit", "digits", "non-capturing"] : ["production", "non-capturing"])};
const records=[];
for(const mode of modes){
  const capturing=mode!=='non-capturing',searchMode=capturing?mode:'production';
  scan(capturing,searchMode); // untimed warm-up, same process and subject
  ${diagnostic ? "vm.diagnostics.reset();" : ""}
  const before=typeof globalThis.regexpCaptureAllocations==='function'?globalThis.regexpCaptureAllocations():null;
  const started=performance.now();
  const result=scan(capturing,searchMode);
  const elapsed=performance.now()-started;
  const allocations=before===null?null:globalThis.regexpCaptureAllocations()-before;
  if(result.total!==99480900||result.matches!==200000||result.lastIndex!==0)throw new Error('Capture checksum mismatch '+JSON.stringify(result));
  records.push({mode:mode,result:result,elapsedMs:elapsed,allocations:allocations${diagnostic ? ",profile:vm.diagnostics.snapshot()" : ""}});
}
console.log(JSON.stringify({records:records${diagnostic ? ",nativeFirstUnit:vm.diagnostics.nativeFirstUnit,nativeAppend:vm.diagnostics.nativeAppend" : ""}}));
`;
}

export function pikeSource(vmSource, failureLength = 28) {
    if (
        !Number.isInteger(failureLength) ||
        failureLength < 1 ||
        failureLength > 28
    )
        throw new Error("Pike failure length must be 1 to 28");
    const cases = [
        [pattern, "g", "xx took 123ms"],
        ["(a+)+b", "", "a".repeat(failureLength) + "!"],
        ["(a|aa)*b", "", "aaaaab"],
        [String.raw`(a)\1`, "", "aa"],
        ["(?=a)a", "", "a"],
        ["(a?)*b", "", "aaab"],
        ["(.)", "u", "😀"],
    ];
    const oracles = cases.map(([pattern, flags, subject]) => {
        const match = new RegExp(pattern, flags + "d").exec(subject);
        return match === null
            ? null
            : [
                  match.index,
                  match.index + match[0].length,
                  match.indices
                      .slice(1)
                      .flatMap((pair) => pair || [4294967295, 4294967295]),
              ];
    });
    return `const vm=${vmSource};
const cases=${JSON.stringify(cases)};
const oracles=${JSON.stringify(oracles)};
function shape(r){return r===null?null:[r.start,r.end,Array.from(r.captures).slice(2)]}
const records=[];
for(let index=0;index<cases.length;index++){
  const item=cases[index];
  const compiled=vm.compile(item[0],item[1]);
  vm.diagnostics.reset();const eligible=vm.diagnostics.pikeEligible(compiled);
  vm.setBacktrackBudget(1000000);
  const ordinary=shape(vm.execute(compiled,item[2],0,false)),ordinaryProfile=vm.diagnostics.snapshot();
  vm.diagnostics.reset();
  vm.setBacktrackBudget(0);
  const actual=shape(vm.execute(compiled,item[2],0,false));
  const switched=vm.diagnostics.snapshot();
  let forced=null,agreement=null,forcedProfile=null;
  const oracleAgreement=JSON.stringify(ordinary)===JSON.stringify(oracles[index])&&JSON.stringify(actual)===JSON.stringify(oracles[index]);
  if(!oracleAgreement)throw new Error('Pike Node oracle disagreement');
  if(eligible){vm.diagnostics.reset();forced=shape(vm.diagnostics.forcePike(compiled,item[2],0,false));forcedProfile=vm.diagnostics.snapshot();agreement=JSON.stringify(actual)===JSON.stringify(forced)&&JSON.stringify(ordinary)===JSON.stringify(forced);if(!agreement)throw new Error('Pike disagreement');}
  records.push({pattern:item[0],flags:item[1],eligible:eligible,ordinary:ordinary,ordinaryProfile:ordinaryProfile,actual:actual,switched:switched,forced:forced,forcedProfile:forcedProfile,agreement:agreement,oracleAgreement:oracleAgreement});
}
console.log(JSON.stringify({pike:records,nativeFirstUnit:vm.diagnostics.nativeFirstUnit,nativeAppend:vm.diagnostics.nativeAppend}));`;
}
