// Standalone replicas of the pinned candidate. No compiler or link options.
import { replaceOnce } from "../../scripts/string-profile-instrument.mjs";
import {
    regexpVmDiagnosticSource,
    regexpVmSource,
} from "../../dist/src/runtime/regexp-vm-source.js";
export function regexpVmCacheSource(policy, pass = "timing") {
    if (
        !["clear", "protect"].includes(policy) ||
        !["timing", "counts", "memory"].includes(pass)
    )
        throw new Error("Invalid cache experiment");
    let source = pass === "counts" ? regexpVmDiagnosticSource : regexpVmSource;
    if (policy === "protect") {
        const declaration = "var compileCache=new Map(),cacheEntries=0;";
        source = replaceOnce(
            source,
            declaration,
            declaration +
                `
  // Stage the first 16 distinct map hits between overflows. Only the
  // buckets are copied: every staged pair still belongs to compileCache.
  var CacheMap=Map,survivors=new CacheMap(),survivorCount=0;
  function protect(pattern,flags,compiled){
    var bucket=survivors.get(pattern);
    if(bucket===undefined){bucket=objectCreate(null);survivors.set(pattern,bucket)}
    if(bucket[flags]===undefined){bucket[flags]=compiled;survivorCount++}
  }`,
        );
        const select = (text) =>
            pass === "counts"
                ? text
                : text.replace(
                      /\/\*@@DIAGNOSTICS\{\*\/[\s\S]*?\/\*\}@@DIAGNOSTICS\*\//g,
                      "",
                  );
        source = replaceOnce(
            source,
            select(`/*@@DIAGNOSTICS{*/diagnosticCounts.cacheClears++;diagnosticCounts.cacheEvictions+=cacheEntries;/*}@@DIAGNOSTICS*/
        compileCache.clear();cacheEntries=0;bucket=undefined;recentGlobal=null;
        if(intrinsic)intrinsic.collectPattern=undefined`),
            select(`
        /*@@DIAGNOSTICS{*/diagnosticCounts.cacheEvictions+=cacheEntries-survivorCount;/*}@@DIAGNOSTICS*/
        compileCache=survivors;cacheEntries=survivorCount;
        survivors=new CacheMap();survivorCount=0;
        // Neither the incoming flags nor a verified global may use an
        // old bucket, even if another flag of that source survived.
        bucket=compileCache.get(pattern);
        if(recentGlobal!==null){
          var recentBucket=compileCache.get(intrinsic.collectPattern);
          if(recentBucket===undefined||recentBucket.g!==recentGlobal){
            recentGlobal=null;intrinsic.collectPattern=undefined
          }
        }`),
        );
        const last =
            "lastPattern=pattern;lastFlags=flags;lastCompiled=compiled;";
        source = replaceOnce(
            source,
            last,
            "else if(survivorCount<16)protect(pattern,flags,compiled);\n" +
                last,
        );
    }
    if (pass === "memory") {
        const anchor =
            "setBacktrackBudget:function(steps){backtrackBudget=steps}";
        source = replaceOnce(
            source,
            anchor,
            anchor +
                `,finishCacheProbe:function(release,detachSearch){
      var count=cacheEntries;
      if(release){
        compileCache=null;cacheEntries=0;
        ${policy === "protect" ? "survivors=null;survivorCount=0;" : ""}
        lastPattern=null;lastFlags=null;lastCompiled=null;recentGlobal=null;
        if(intrinsic)intrinsic.collectPattern=undefined
      }
      // The last search shares the compiled tree and lazy program even
      // without the compile cache. Measure that overlap separately.
      if(detachSearch){
        searched=null;code=null;data=null;searchAscii=null;searchPrefix=null;
        searchScan=undefined;searchLiterals=undefined;searchUnits=undefined
      }
      return count
    }`,
        );
    }
    return source;
}
