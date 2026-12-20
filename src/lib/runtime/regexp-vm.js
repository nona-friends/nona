(function(){
  var intrinsic=typeof __nonaRegexpVm==='function'?__nonaRegexpVm:null;
  var safeSlice=intrinsic?intrinsic.replaceSlice:String.prototype.slice;
  var safeIndexOf=intrinsic?intrinsic.replaceIndexOf:String.prototype.indexOf;
  var safeCharCodeAt=intrinsic?intrinsic.replaceCharCodeAt:String.prototype.charCodeAt;
  var safeStartsWith=intrinsic&&intrinsic.replaceStartsWith?intrinsic.replaceStartsWith:String.prototype.startsWith;
  var PositionArray=intrinsic?intrinsic.positionArrayConstructor:Uint32Array;
  var ByteArray=intrinsic?intrinsic.byteArrayConstructor:Uint8Array;
  var byteFill=intrinsic?intrinsic.byteArrayFill:Uint8Array.prototype.fill;
  var nativeScan=intrinsic&&intrinsic.regexpScan?intrinsic.regexpScan:null;
  var nativeMatchSlot=nativeScan&&nativeScan.matchSlot?nativeScan.matchSlot:null;
  var nativeDigitExec=nativeScan&&nativeScan.digitExec?nativeScan.digitExec:null;
  var nativeAscii=nativeScan&&nativeScan.ascii?nativeScan.ascii:null;
  var nativeChoice=nativeScan&&nativeScan.choice?nativeScan.choice:null;
  /*@@DIAGNOSTICS{*/
  // Direct bench cores are outside the private prelude scope. The diagnostic
  // image builder exposes aliases of the SAME native helpers, never substitutes.
  if(nativeScan===null&&typeof globalThis.regexpCaptureFirstUnitScan==='function')nativeScan=globalThis.regexpCaptureFirstUnitScan;
  // This entire region and every call site are removed by vmCore in ordinary builds.
  // Timings are exclusive: nested phases are subtracted from their parent.
  var diagnosticCounts,diagnosticTimes,diagnosticCalls,diagnosticStack=[],diagnosticMode='production';
  // Successful pairs seen during the lifetime of this diagnostic core.
  // The history holds source/flags independently of compiled trees and programs.
  var diagnosticHistory=new Map();
  function diagnosticReset(){
    diagnosticCounts={candidatePositions:0,prefixSearches:0,firstUnitSearches:0,captureCopies:0,captureBounds:0,substrings:0,substringUnits:0,publicResults:0,indexPairs:0,
      digitSearches:0,digitHits:0,captureBuffersSaved:0,pikeEligible:0,pikeIneligible:0,pikeEntries:0,pikeSwitches:0,switchBacktracks:0,pikeActiveSamples:0,pikeActiveTotal:0,pikeActivePeak:0,pikeRegisterCopies:0,pikeRegisterSlots:0,
      lastPatternHits:0,mapHits:0,cacheMisses:0,firstCompilations:0,recompilations:0,failedCompilations:0,cacheClears:0,cacheEvictions:0,
      residentPairs:cacheEntries,peakResidentPairs:cacheEntries,verifiedGlobalBypasses:0};
    diagnosticTimes={};diagnosticCalls={}
  }
  function diagnosticCompiled(pattern,flags){
    var seen=diagnosticHistory.get(pattern);
    if(seen===undefined){seen=objectCreate(null);diagnosticHistory.set(pattern,seen)}
    if(seen[flags]===true)diagnosticCounts.recompilations++;
    else{seen[flags]=true;diagnosticCounts.firstCompilations++}
  }
  function diagnosticEnter(name){var frame={name:name,start:performance.now(),child:0};append(diagnosticStack,frame);return frame}
  function diagnosticLeave(frame){
    var elapsed=performance.now()-frame.start;diagnosticStack.pop();
    diagnosticTimes[frame.name]=(diagnosticTimes[frame.name]||0)+elapsed-frame.child;
    diagnosticCalls[frame.name]=(diagnosticCalls[frame.name]||0)+1;
    if(diagnosticStack.length)diagnosticStack[diagnosticStack.length-1].child+=elapsed
  }
  function diagnosticWrap(fn,name){return function(){var frame=diagnosticEnter(name);try{return fn.apply(this,arguments)}finally{diagnosticLeave(frame)}}}
  function diagnosticSnapshot(){
    function copy(record){var result=objectCreate(null);for(var key in record)result[key]=record[key];return result}
    return {counts:copy(diagnosticCounts),exclusiveMs:copy(diagnosticTimes),calls:copy(diagnosticCalls)}
  }
  function diagnosticFirstUnit(subject,start,units){
    if(nativeScan!==null)return nativeScan(subject,start,units);
    for(var at=start;at<subject.length;at++)if(safeIndexOf.call(units,subject[at])>=0)return at;
    return -1
  }
  /*}@@DIAGNOSTICS*/
  // CreateDataProperty at the end: natively in Nona (captured below as
  // __nonaRegexpVm.append), through a reused descriptor elsewhere.
  var appendDescriptor={value:undefined,writable:true,enumerable:true,configurable:true};
  var nativeAppend=intrinsic&&intrinsic.append?intrinsic.append:function(array,value){appendDescriptor.value=value;Object.defineProperty(array,array.length,appendDescriptor);appendDescriptor.value=undefined};
  /*@@DIAGNOSTICS{*/if(intrinsic===null&&typeof globalThis.regexpCaptureAppend==='function')nativeAppend=globalThis.regexpCaptureAppend;/*}@@DIAGNOSTICS*/
  function append(array,value){nativeAppend(array,value)}
  // Array.prototype.slice captured before user code runs: CreateDataProperty
  // semantics (no setters on Array.prototype can interfere), one native
  // call instead of a defineProperty per element.
  var arraySlice=Array.prototype.slice;
  // The match result's named properties (exec): Object.defineProperty and
  // Object.create as the prelude found them before user code, and a data
  // descriptor without a prototype, so that a get or set on Object.prototype
  // cannot turn it into an accessor descriptor.
  var defineProperty=intrinsic&&intrinsic.replaceDefineProperty?intrinsic.replaceDefineProperty:Object.defineProperty;
  var objectCreate=intrinsic&&intrinsic.replaceCreate?intrinsic.replaceCreate:Object.create;
  var dataField=objectCreate(null);
  dataField.value=undefined;dataField.writable=true;dataField.enumerable=true;dataField.configurable=true;
  // An assignment to a fresh array creates the same data property as
  // defineProperty (CreateDataProperty) when no object on its prototype
  // chain has the key: while Array.prototype inherits from Object.prototype,
  // both are ordinary objects, so the in checks below are not observable,
  // and Object.prototype's prototype is always null.
  var getPrototypeOf=intrinsic&&intrinsic.replaceGetPrototypeOf?intrinsic.replaceGetPrototypeOf:Object.getPrototypeOf;
  var objectPrototype=intrinsic&&intrinsic.replaceObjectPrototype?intrinsic.replaceObjectPrototype:Object.prototype;
  var arrayPrototype=getPrototypeOf([]);
  function plainResultKeys(){
    if(getPrototypeOf(arrayPrototype)!==objectPrototype)return false;
    return !('index' in arrayPrototype)&&!('input' in arrayPrototype)&&!('groups' in arrayPrototype)
  }
  function slice(string,start,end){
    /*@@DIAGNOSTICS{*/diagnosticCounts.substrings++;diagnosticCounts.substringUnits+=Math.max(0,(end===undefined?string.length:end)-start);/*}@@DIAGNOSTICS*/
    return safeSlice.call(string,start,end)
  }
  function indexOf(string,value){return safeIndexOf.call(string,value)}
  function charCodeAt(string,index){return safeCharCodeAt.call(string,index)}
  var unicodeData=@@UNICODE_DATA@@;
  var rangeCache={};
  function propertyRanges(name){
    if(typeof rangeCache[name]==='object')return rangeCache[name];
    if(unicodeData.names===null)throw new Error(@@NO_PROPERTIES@@);
    var index=unicodeData.names[name];
    if(typeof index!=='number')throw new SyntaxError('Invalid Unicode property');
    var encoded=unicodeData.values[index];
    var ranges=[];
    for(var i=0;i<encoded.length;i+=12)append(ranges,[parseInt(slice(encoded,i,i+6),16),parseInt(slice(encoded,i+6,i+12),16)]);
    rangeCache[name]=ranges;
    return ranges
  }
  // The properties of strings of v mode (Unicode Emoji sequences). Each is
  // a set of code point ranges plus strings; RGI_Emoji is the union of the
  // other six. The data is linked only when a source names one of them.
  /*@@UNICODE_SETS{*/
  var stringPropertyNames=['Basic_Emoji','Emoji_Keycap_Sequence','RGI_Emoji_Modifier_Sequence','RGI_Emoji_Flag_Sequence','RGI_Emoji_Tag_Sequence','RGI_Emoji_ZWJ_Sequence'];
  function isStringProperty(name){
    if(name==='RGI_Emoji')return true;
    for(var i=0;i<stringPropertyNames.length;i++)if(stringPropertyNames[i]===name)return true;
    return false
  }
  var emojiData=@@EMOJI_DATA@@;
  var stringPropertyCache={};
  function stringPropertySet(name){
    if(typeof stringPropertyCache[name]==='object')return stringPropertyCache[name];
    if(emojiData===null)throw new Error(@@NO_STRING_PROPERTIES@@);
    var set={ranges:[],strings:[]};
    if(name==='RGI_Emoji'){
      // The six properties are disjoint: their strings are concatenated.
      for(var i=0;i<stringPropertyNames.length;i++){
        var part=stringPropertySet(stringPropertyNames[i]);
        set.ranges=rangeUnion(set.ranges,part.ranges);
        for(var j=0;j<part.strings.length;j++)append(set.strings,part.strings[j])
      }
    }else{
      // r: ranges as 12 hex digits each; s: the sequences, separated by commas.
      var entry=emojiData[name],encoded=entry.r,begin=0;
      for(var i=0;i<encoded.length;i+=12)append(set.ranges,[parseInt(slice(encoded,i,i+6),16),parseInt(slice(encoded,i+6,i+12),16)]);
      encoded=entry.s;
      for(var i=0;i<=encoded.length&&encoded.length>0;i++)if(i===encoded.length||charCodeAt(encoded,i)===44){append(set.strings,slice(encoded,begin,i));begin=i+1}
    }
    stringPropertyCache[name]=set;
    return set
  }
  /*}@@UNICODE_SETS*/
  function propertyMatch(ranges,point){
    var low=0,high=ranges.length-1;
    while(low<=high){var middle=(low+high)>>1,range=ranges[middle];if(point<range[0])high=middle-1;else if(point>range[1])low=middle+1;else return true}
    return false
  }
  function propertyBitmap(ranges){
    if(ranges.bitmap!==undefined)return ranges.bitmap;
    var bitmap=new ByteArray(0x110000);
    for(var i=0;i<ranges.length;i++){
      if(intrinsic)intrinsic.safeCall(byteFill,bitmap,1,ranges[i][0],ranges[i][1]+1);
      else byteFill.call(bitmap,1,ranges[i][0],ranges[i][1]+1)
    }
    ranges.bitmap=bitmap;
    return bitmap
  }
  var foldReverse={},foldReady=false;
  function foldPoint(point){
    var encoded=unicodeData.folds,low=0,high=encoded.length/12-1;
    while(low<=high){
      var middle=(low+high)>>1,offset=middle*12,source=parseInt(slice(encoded,offset,offset+6),16);
      if(point<source)high=middle-1;
      else if(point>source)low=middle+1;
      else return parseInt(slice(encoded,offset+6,offset+12),16)
    }
    return point
  }
  function foldAlternates(point){
    if(!foldReady){
      var encoded=unicodeData.folds;
      for(var i=0;i<encoded.length;i+=12){
        var source=parseInt(slice(encoded,i,i+6),16),target=foldPoint(parseInt(slice(encoded,i+6,i+12),16));
        var list=foldReverse[target];
        if(list===undefined){list=[];foldReverse[target]=list}
        append(list,source)
      }
      foldReady=true
    }
    return foldReverse[point]
  }
  function legacyCanonical(point){
    var upper=String.fromCharCode(point).toUpperCase();
    if(upper.length!==1)return point;
    var result=charCodeAt(upper,0);
    return point>=128&&result<128?point:result
  }
  /*@@UNICODE_SETS{*/
  // The number of code points in sorted disjoint ranges.
  function rangeSize(a){
    var size=0;
    for(var i=0;i<a.length;i++)size+=a[i][1]-a[i][0]+1;
    return size
  }
  // Character sets of UnicodeSets mode (the v flag), evaluated when the
  // pattern is compiled: ranges is a sorted list of disjoint, non-adjacent
  // [from, to] code point ranges; strings lists the members that are not one
  // code point (the empty string or several code points).
  function rangeUnion(a,b){
    var out=[],i=0,j=0;
    while(i<a.length||j<b.length){
      var next=j>=b.length||i<a.length&&a[i][0]<=b[j][0]?a[i++]:b[j++],last=out.length-1;
      if(last>=0&&next[0]<=out[last][1]+1){if(next[1]>out[last][1])out[last]=[out[last][0],next[1]]}
      else append(out,[next[0],next[1]])
    }
    return out
  }
  function rangeIntersect(a,b){
    var out=[],i=0,j=0;
    while(i<a.length&&j<b.length){
      var from=a[i][0]>b[j][0]?a[i][0]:b[j][0],to=a[i][1]<b[j][1]?a[i][1]:b[j][1];
      if(from<=to)append(out,[from,to]);
      if(a[i][1]<b[j][1])i++;else j++
    }
    return out
  }
  function rangeComplement(a){
    var out=[],from=0;
    for(var i=0;i<a.length;i++){if(a[i][0]>from)append(out,[from,a[i][0]-1]);from=a[i][1]+1}
    if(from<=0x10ffff)append(out,[from,0x10ffff]);
    return out
  }
  function stringKeys(strings){
    var keys={};
    for(var i=0;i<strings.length;i++)keys['$'+strings[i]]=true;
    return keys
  }
  // The strings of a that are (keep) or are not (!keep) strings of b.
  function stringFilter(a,b,keep){
    var keys=stringKeys(b),out=[];
    for(var i=0;i<a.length;i++)if((keys['$'+a[i]]===true)===keep)append(out,a[i]);
    return out
  }
  // The strings of a and then those of b, without duplicates.
  function stringUnion(a,b){
    var out=[],keys={};
    for(var i=0;i<a.length+b.length;i++){
      var string=i<a.length?a[i]:b[i-a.length];
      if(keys['$'+string]!==true){keys['$'+string]=true;append(out,string)}
    }
    return out
  }
  function setUnion(a,b){return {ranges:rangeUnion(a.ranges,b.ranges),strings:stringUnion(a.strings,b.strings)}}
  function setIntersect(a,b){return {ranges:rangeIntersect(a.ranges,b.ranges),strings:stringFilter(a.strings,b.strings,true)}}
  function setSubtract(a,b){return {ranges:rangeIntersect(a.ranges,rangeComplement(b.ranges)),strings:stringFilter(a.strings,b.strings,false)}}
  // Simple case folding (MaybeSimpleCaseFolding): the folding table parsed
  // once, with the entries ordered by target and the ranges of the code
  // points that fold to another one.
  var foldTable=null;
  function foldEntries(){
    if(foldTable!==null)return foldTable;
    var encoded=unicodeData.folds,sources=[],targets=[],order=[],sourceRanges=[];
    for(var i=0;i<encoded.length;i+=12){
      var source=parseInt(slice(encoded,i,i+6),16);
      append(sources,source);append(targets,parseInt(slice(encoded,i+6,i+12),16));append(order,order.length);
      var last=sourceRanges.length-1;
      if(last>=0&&sourceRanges[last][1]+1===source)sourceRanges[last]=[sourceRanges[last][0],source];
      else append(sourceRanges,[source,source])
    }
    // Bottom-up merge sort of the entry indices by target.
    for(var width=1;width<order.length;width*=2){
      var merged=[];
      for(var begin=0;begin<order.length;begin+=2*width){
        var left=begin,middle=begin+width<order.length?begin+width:order.length,right=middle;
        var end=begin+2*width<order.length?begin+2*width:order.length;
        while(left<middle||right<end){
          if(right>=end||left<middle&&targets[order[left]]<=targets[order[right]])append(merged,order[left++]);
          else append(merged,order[right++])
        }
      }
      order=merged
    }
    foldTable={sources:sources,targets:targets,order:order,fixed:rangeComplement(sourceRanges)};
    return foldTable
  }
  function foldRanges(ranges){
    if(rangeSize(ranges)<=64){
      var points=[];
      for(var i=0;i<ranges.length;i++)for(var p=ranges[i][0];p<=ranges[i][1];p++){var f=foldPoint(p);points=rangeUnion(points,[[f,f]])}
      return points
    }
    var table=foldEntries(),extra=[];
    for(var k=0;k<table.order.length;k++){
      var entry=table.order[k],target=table.targets[entry],last=extra.length-1;
      if(!propertyMatch(ranges,table.sources[entry]))continue;
      if(last>=0&&extra[last][1]+1>=target){if(target>extra[last][1])extra[last]=[extra[last][0],target]}
      else append(extra,[target,target])
    }
    return rangeUnion(rangeIntersect(ranges,table.fixed),extra)
  }
  function foldString(string){
    var out='';
    for(var i=0;i<string.length;){var point=string.codePointAt(i);out+=String.fromCodePoint(foldPoint(point));i+=point>0xffff?2:1}
    return out
  }
  function foldSet(set){
    var strings=[];
    for(var i=0;i<set.strings.length;i++)append(strings,foldString(set.strings[i]));
    return {ranges:foldRanges(set.ranges),strings:stringUnion(strings,[])}
  }
  // CharacterComplement: under ignore case, of the code points that simple
  // case folding leaves unchanged.
  function setComplement(set,ignore){
    var ranges=rangeComplement(set.ranges);
    return {ranges:ignore?rangeIntersect(ranges,foldEntries().fixed):ranges,strings:[]}
  }
  function pointLength(string){
    var count=0;
    for(var i=0;i<string.length;i++){var unit=charCodeAt(string,i);if(unit<0xd800||unit>0xdbff||i+1>=string.length||charCodeAt(string,i+1)<0xdc00||charCodeAt(string,i+1)>0xdfff)count++;else{count++;i++}}
    return count
  }
  // The pattern node of a set: its strings longest first, then the single
  // code points, then the empty string (CompileAtom of a v-mode class). The
  // strings form one 'strings' node, which tries them in that order.
  function classSetNode(set){
    // Unicode sets use the same no-mask sentinel as other Unicode classes.
    var single={kind:'class',value:{inverted:false,items:[{ranges:set.ranges}],ascii:null}};
    if(set.strings.length===0)return single;
    var lengths=[],longest=0,list=[],branches=[],empty=false;
    for(var i=0;i<set.strings.length;i++){var size=pointLength(set.strings[i]);append(lengths,size);if(size>longest)longest=size}
    for(var size=longest;size>0;size--)for(var i=0;i<set.strings.length;i++)if(lengths[i]===size)append(list,set.strings[i]);
    for(var i=0;i<set.strings.length;i++)if(lengths[i]===0)empty=true;
    if(list.length>0)append(branches,{kind:'strings',value:list});
    if(set.ranges.length>0)append(branches,single);
    if(empty)append(branches,{kind:'sequence',value:[]});
    return {kind:'group',capture:0,value:{kind:'alternative',value:branches}}
  }
  var digitRanges=[[48,57]],wordRanges=[[48,57],[65,90],[95,95],[97,122]];
  var spaceRanges=[[9,13],[32,32],[0xa0,0xa0],[0x1680,0x1680],[0x2000,0x200a],[0x2028,0x2029],[0x202f,0x202f],[0x205f,0x205f],[0x3000,0x3000],[0xfeff,0xfeff]];
  /*}@@UNICODE_SETS*/
  // Compiled patterns are immutable: a regular expression that is executed
  // repeatedly (every global match loop does this) is parsed once.
  // Index first by the original pattern and then by exact flags. This
  // avoids copying a new key when a loop alternates large expressions.
  // Count pairs, not distinct patterns, for the original 256-entry bound.
  var compileCache=new Map(),cacheEntries=0;
  /*@@PROTECT{*/
  // Stage the first 16 distinct map hits between overflows. Only the
  // buckets are copied: every staged pair still belongs to compileCache.
  var CacheMap=Map,survivors=new CacheMap(),survivorCount=0;
  function protect(pattern,flags,compiled){
    var bucket=survivors.get(pattern);
    if(bucket===undefined){bucket=objectCreate(null);survivors.set(pattern,bucket)}
    if(bucket[flags]===undefined){bucket[flags]=compiled;survivorCount++}
  }
  /*}@@PROTECT*/
  /*@@DIAGNOSTICS{*/diagnosticReset();/*}@@DIAGNOSTICS*/
  var recentGlobal=null;
  // The last pattern compiled: a loop that executes one expression (every
  // global match does) skips building the key and the Map lookup.
  var lastPattern=null,lastFlags=null,lastCompiled=null;
  // Unicode mode is the u flag or the v flag (unicodeSets).
  function isUnicode(flags){return indexOf(flags,'u')>=0||indexOf(flags,'v')>=0}
  function compile(pattern,flags){
    if(pattern===lastPattern&&flags===lastFlags){/*@@DIAGNOSTICS{*/diagnosticCounts.lastPatternHits++;/*}@@DIAGNOSTICS*/return lastCompiled}
    var bucket=compileCache.get(pattern),compiled=bucket===undefined?undefined:bucket[flags];
    /*@@DIAGNOSTICS{*/if(compiled!==undefined)diagnosticCounts.mapHits++;/*}@@DIAGNOSTICS*/
    if(compiled===undefined){
      /*@@DIAGNOSTICS{*/diagnosticCounts.cacheMisses++;try{/*}@@DIAGNOSTICS*/
      compiled=compileUncached(pattern,flags);
      /*@@DIAGNOSTICS{*/}catch(error){diagnosticCounts.failedCompilations++;throw error}diagnosticCompiled(pattern,flags);/*}@@DIAGNOSTICS*/
      if(cacheEntries>=256){
        /*@@CLEAR{*/
        /*@@DIAGNOSTICS{*/diagnosticCounts.cacheClears++;diagnosticCounts.cacheEvictions+=cacheEntries;/*}@@DIAGNOSTICS*/
        compileCache.clear();cacheEntries=0;bucket=undefined;recentGlobal=null;
        if(intrinsic)intrinsic.collectPattern=undefined
        /*}@@CLEAR*/
        /*@@PROTECT{*/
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
        }
        /*}@@PROTECT*/
      }
      if(bucket===undefined){bucket=objectCreate(null);compileCache.set(pattern,bucket)}
      bucket[flags]=compiled;cacheEntries++
      /*@@DIAGNOSTICS{*/;diagnosticCounts.residentPairs=cacheEntries;if(cacheEntries>diagnosticCounts.peakResidentPairs)diagnosticCounts.peakResidentPairs=cacheEntries;/*}@@DIAGNOSTICS*/
    }
    /*@@PROTECT{*/else if(survivorCount<16)protect(pattern,flags,compiled);/*}@@PROTECT*/
    lastPattern=pattern;lastFlags=flags;lastCompiled=compiled;
    return compiled
  }
  // A mandatory literal prefix, one captured greedy ASCII digit run and a
  // literal suffix starting with a non-digit. The suffix cannot consume a
  // digit, so a failed suffix never needs to backtrack through the run.
  // All other trees and character modes keep the general VM.
  function digitCaptureShape(compiled){
    if(compiled.groups!==1||compiled.modifiers||indexOf(compiled.flags,'i')>=0||indexOf(compiled.flags,'m')>=0||indexOf(compiled.flags,'s')>=0||isUnicode(compiled.flags)||compiled.tree.kind!=='sequence')return null;
    var nodes=compiled.tree.value,prefix='',suffix='',found=false;
    for(var i=0;i<nodes.length;i++){
      var node=nodes[i];
      if(node.kind==='char'){if(found)suffix+=node.value;else prefix+=node.value;continue}
      if(found||node.kind!=='group'||node.capture!==1)return null;
      var inner=node.value;
      if(inner.kind==='sequence'&&inner.value.length===1)inner=inner.value[0];
      if(inner.kind!=='repeat'||inner.min!==1||inner.max!==Infinity||inner.lazy||inner.value.kind!=='classEscape'||inner.value.value!=='d')return null;
      found=true
    }
    if(!found||!prefix||!suffix||suffix[0]>='0'&&suffix[0]<='9')return null;
    return {prefix:prefix,suffix:suffix}
  }
  function usesDigitCapture(compiled){
    /*@@DIAGNOSTICS{*/if(diagnosticMode!=='production')return false;/*}@@DIAGNOSTICS*/
    return compiled.digitCapture!==null
  }
  function digitCaptureSearch(shape,subject,start,sticky){
    /*@@DIAGNOSTICS{*/diagnosticCounts.digitSearches++;/*}@@DIAGNOSTICS*/
    for(var at=start;at<=subject.length;at++){
      /*@@DIAGNOSTICS{*/var prefixFrame=diagnosticEnter('prefixSearch');diagnosticCounts.prefixSearches++;/*}@@DIAGNOSTICS*/
      var begin=sticky?(safeStartsWith.call(subject,shape.prefix,at)?at:-1):safeIndexOf.call(subject,shape.prefix,at);
      /*@@DIAGNOSTICS{*/diagnosticLeave(prefixFrame);/*}@@DIAGNOSTICS*/
      if(begin<0)return null;at=begin;
      /*@@DIAGNOSTICS{*/diagnosticCounts.candidatePositions++;var digitFrame=diagnosticEnter('digitRun');/*}@@DIAGNOSTICS*/
      var from=at+shape.prefix.length,end=from;
      while(end<subject.length){var unit=charCodeAt(subject,end);if(unit<48||unit>57)break;end++}
      var hit=end>from&&safeStartsWith.call(subject,shape.suffix,end);
      /*@@DIAGNOSTICS{*/diagnosticLeave(digitFrame);/*}@@DIAGNOSTICS*/
      if(hit){
        /*@@DIAGNOSTICS{*/diagnosticCounts.digitHits++;/*}@@DIAGNOSTICS*/
        // These scalar bounds belong to this call. Public exec consumes them
        // directly; execute materializes its independently owned bounds array.
        // An own captures field also prevents reads through prototype hooks.
        return {start:at,end:end+shape.suffix.length,captures:undefined,captureStart:from,captureEnd:end}
      }
      if(sticky)return null;
      // A later capture beginning inside this run reaches the same rejected
      // suffix. Resume at the first prefix whose capture can begin past it.
      at=end-shape.prefix.length
    }
    return null
  }
  // Four 32-bit words cover ASCII. Compile points, inclusive ranges and
  // the decimal digit escape. Other escapes retain the generic matcher.
  function asciiClassMask(items,inverted){
    var bits=[0,0,0,0];
    for(var i=0;i<items.length;i++){
      var item=items[i],low,high;
      if(item.range){low=item.from;high=item.to}
      else if(!item.set)low=high=item.point;
      else if(item.escape==='d'){low=48;high=57}
      else return null;
      if(low>127)continue;
      if(high>127)high=127;
      for(var word=low>>>5;word<=(high>>>5);word++){
        var start=word===(low>>>5)?(low&31):0;
        var end=word===(high>>>5)?(high&31):31;
        bits[word]|=(-1<<start)&(-1>>>(31-end))
      }
    }
    if(inverted)for(var w=0;w<4;w++)bits[w]=~bits[w];
    return bits
  }
  function compileUncached(pattern,flags){
    var at=0,groups=0,names=[],totalGroups=0,inClass=0,hasNamedGroup=false,modifiers=false;
    var unicodeSets=indexOf(flags,'v')>=0,ignoreSets=unicodeSets&&indexOf(flags,'i')>=0;
    // The v-mode class syntax is linked only when a source can use the v flag.
    if(unicodeSets&&@@NO_UNICODE_SETS@@!==null)throw new Error(@@NO_UNICODE_SETS@@);
    // Classes nest in v mode: inClass is the depth of the open classes.
    // path: (disjunction id, branch) pairs from the root to the parse position.
    var path=[],paths=[],disjunctions=0;
    for(var scan=0;scan<pattern.length;scan++){
      var mark=pattern[scan];
      if(mark==='\\'){scan++;continue}
      if(inClass>0){if(mark===']')inClass--;else if(mark==='['&&unicodeSets)inClass++;continue}
      if(mark==='['){inClass=1;continue}
      if(mark==='('&&pattern[scan+1]==='?'&&pattern[scan+2]==='<'&&pattern[scan+3]!=='='&&pattern[scan+3]!=='!')hasNamedGroup=true;
      // Only ( and (?<name> capture: (?:, lookarounds and modifiers (?i-m:) do not.
      if(mark==='('&&(pattern[scan+1]!=='?'||pattern[scan+2]==='<'&&pattern[scan+3]!=='='&&pattern[scan+3]!=='!'))totalGroups++
    }
    function error(){throw new SyntaxError('Invalid regular expression')}
    function digit(c){return c>='0'&&c<='9'}
    function hex(c){
      if(c===undefined)return -1;
      var n=charCodeAt(c,0);
      return n>=48&&n<=57?n-48:n>=65&&n<=70?n-55:n>=97&&n<=102?n-87:-1
    }
    function groupName(){
      var name='';
      while(at<pattern.length&&pattern[at]!=='>'){
        var character=pattern[at++];
        if(character==='\\'){
          if(pattern[at++]!=='u')error();
          var value=0,count=0,braced=pattern[at]==='{';
          if(braced){
            at++;
            while(at<pattern.length&&pattern[at]!=='}'){
              var digitValue=hex(pattern[at++]);if(digitValue<0)error();
              value=value*16+digitValue;count++;if(value>0x10ffff)error()
            }
            if(count===0||pattern[at]!=='}')error();at++
          }else{
            for(var j=0;j<4;j++){
              var digitValue=hex(pattern[at++]);if(digitValue<0)error();
              value=value*16+digitValue
            }
          }
          character=String.fromCodePoint(value)
        }
        name+=character
      }
      if(pattern[at]!=='>')error();at++;
      if(name.length===0)error();
      for(var i=0;i<name.length;){
        var point=name.codePointAt(i),valid;
        if(i===0)valid=point===36||point===95||point>=65&&point<=90||point>=97&&point<=122||point>127&&propertyMatch(propertyRanges('ID_Start'),point);
        else valid=point===36||point===95||point>=65&&point<=90||point>=97&&point<=122||point>=48&&point<=57||point===0x200c||point===0x200d||point>127&&propertyMatch(propertyRanges('ID_Continue'),point);
        if(!valid)error();
        i+=point>0xffff?2:1
      }
      return name
    }
    function parseClass(body){
      var inverted=body[0]==='^',cursor=inverted?1:0,unicode=isUnicode(flags),items=[];
      function unit(){
        var c=body[cursor++],point=charCodeAt(c,0);
        if(c!=='\\'){
          if(unicode&&point>=0xd800&&point<=0xdbff&&cursor<body.length){
            var low=charCodeAt(body,cursor);
            if(low>=0xdc00&&low<=0xdfff){cursor++;point=0x10000+(point-0xd800)*1024+(low-0xdc00)}
          }
          return {point:point,set:false}
        }
        if(cursor>=body.length)error();
        c=body[cursor++];
        if(c==='d'||c==='D'||c==='w'||c==='W'||c==='s'||c==='S')return {point:0,set:true,escape:c};
        if((c==='p'||c==='P')&&unicode){
          if(body[cursor++]!=='{')error();
          var begin=cursor;
          while(cursor<body.length&&body[cursor]!=='}')cursor++;
          if(begin===cursor||body[cursor]!=='}')error();
          var ranges=propertyRanges(slice(body,begin,cursor++));
          return {point:0,set:true,property:ranges,negated:c==='P'}
        }
        if(c==='x'||c==='u'){
          var count=c==='x'?2:4,value=0;
          if(c==='u'&&unicode&&body[cursor]==='{'){
            cursor++;count=0;
            while(cursor<body.length&&body[cursor]!=='}'){
              var d=hex(body[cursor++]);if(d<0)error();
              value=value*16+d;count++;if(value>0x10ffff)error()
            }
            if(count===0||body[cursor]!=='}')error();
            cursor++;return {point:value,set:false}
          }
          for(var j=0;j<count;j++){
            var d=hex(body[cursor+j]);
            if(d<0){if(unicode)error();return {point:charCodeAt(c,0),set:false}}
            value=value*16+d
          }
          cursor+=count;return {point:value,set:false}
        }
        if(c==='n')point=10;else if(c==='r')point=13;else if(c==='t')point=9;
        else if(c==='v')point=11;else if(c==='f')point=12;else if(c==='b')point=8;
        else if(c>='0'&&c<='7'){
          if(unicode&&c!=='0')error();
          if(unicode&&body[cursor]>='0'&&body[cursor]<='9')error();
          point=charCodeAt(c,0)-48;
          var limit=point<=3?3:2,used=1;
          while(!unicode&&used<limit&&body[cursor]>='0'&&body[cursor]<='7'){
            point=point*8+charCodeAt(body,cursor++)-48;used++
          }
        }
        else if(c==='c'&&cursor<body.length){
          var control=charCodeAt(body,cursor);
          if(control>=65&&control<=90||control>=97&&control<=122){cursor++;point=control%32}
          else if(unicode)error();
          // Annex B.1.4 ClassControlLetter: decimal digits and _ also take % 32;
          // otherwise the class holds \\ and the c is read as the next atom.
          else if(control>=48&&control<=57||control===95){cursor++;point=control%32}
          else{cursor--;point=92}
        }
        else if(c==='c'&&!unicode){cursor--;point=92}
        else{
          if(unicode&&indexOf('^$\\.*+?()[]{}|/-',c)<0)error();
          point=charCodeAt(c,0)
        }
        return {point:point,set:false}
      }
      function codePointUnit(){
        var first=unit();
        if(unicode&&!first.set&&first.point>=0xd800&&first.point<=0xdbff&&cursor<body.length&&body[cursor]!=='-'){
          var saved=cursor,second=unit();
          if(!second.set&&second.point>=0xdc00&&second.point<=0xdfff)
            first.point=0x10000+(first.point-0xd800)*1024+(second.point-0xdc00);
          else cursor=saved
        }
        return first
      }
      while(cursor<body.length){
        var first=codePointUnit();
        if(body[cursor]==='-'&&cursor+1<body.length){
          cursor++;
          var last=codePointUnit();
          if(first.set||last.set){
            if(unicode)error();
            append(items,first);append(items,{point:45,set:false});append(items,last)
          }else{
            if(first.point>last.point)error();
            append(items,{from:first.point,to:last.point,range:true})
          }
        }else append(items,first)
      }
      return {inverted:inverted,items:items,ascii:unicode||indexOf(flags,'i')>=0?null:asciiClassMask(items,inverted)}
    }
    /*@@UNICODE_SETS{*/
    // ClassContents of v mode (ClassSetExpression), read from the pattern.
    // An operand is {set, strings, point}: its set (case folded under the i
    // flag), whether it MayContainStrings, and the code point of a lone
    // ClassSetCharacter (or -1), which may start a range.
    function leaf(set){return ignoreSets?foldSet(set):set}
    function classSetCharacter(){
      if(at>=pattern.length)error();
      var c=pattern[at];
      if(c==='\\'){
        var e=pattern[at+1];
        if(e==='b'){at+=2;return 8}
        // \ ClassSetReservedPunctuator.
        if(e!==undefined&&indexOf('&-!#%,:;<=>@\x60~',e)>=0){at+=2;return charCodeAt(e,0)}
        if(e==='0'&&!digit(pattern[at+2])){at+=2;return 0}
        if(e===undefined||digit(e)||e==='k'||e==='B')error();
        at++;
        var escape=escaped();
        if(escape.kind!=='char')error();
        return escape.value.codePointAt(0)
      }
      // ClassSetSyntaxCharacter and ClassSetReservedDoublePunctuator.
      if(indexOf('()[]{}/-|',c)>=0)error();
      if(pattern[at+1]===c&&indexOf('&!#$%*+,.:;<=>?@^\x60~',c)>=0)error();
      var point=pattern.codePointAt(at);
      at+=point>0xffff?2:1;
      return point
    }
    function classSetOperand(){
      if(pattern[at]==='['){at++;var nested=nestedClass();return {set:nested.set,strings:nested.strings,point:-1}}
      if(pattern[at]==='\\'&&pattern[at+1]==='q'){
        // ClassStringDisjunction: \q{a|bc|}.
        at+=2;
        if(pattern[at++]!=='{')error();
        var ranges=[],strings=[],text='',count=0,may=false;
        for(;;){
          if(at>=pattern.length)error();
          var k=pattern[at];
          if(k==='|'||k==='}'){
            at++;
            if(count===1){var point=text.codePointAt(0);ranges=rangeUnion(ranges,[[point,point]])}
            else{may=true;append(strings,text)}
            text='';count=0;
            if(k==='}')break;
            continue
          }
          text+=String.fromCodePoint(classSetCharacter());count++
        }
        return {set:leaf({ranges:ranges,strings:stringUnion(strings,[])}),strings:may,point:-1}
      }
      if(pattern[at]==='\\'&&at+1<pattern.length&&indexOf('dDsSwWpP',pattern[at+1])>=0){
        var kind=pattern[at+1],base;
        at+=2;
        if(kind==='p'||kind==='P'){
          if(pattern[at++]!=='{')error();
          var begin=at;
          while(at<pattern.length&&pattern[at]!=='}')at++;
          if(at===begin||pattern[at]!=='}')error();
          var property=slice(pattern,begin,at++);
          if(isStringProperty(property)){
            if(kind==='P')error();
            return {set:leaf(stringPropertySet(property)),strings:true,point:-1}
          }
          base=propertyRanges(property)
        }
        else base=kind==='d'||kind==='D'?digitRanges:kind==='w'||kind==='W'?wordRanges:spaceRanges;
        var set=leaf({ranges:base,strings:[]});
        if(kind==='D'||kind==='W'||kind==='S'||kind==='P')set=setComplement(set,ignoreSets);
        return {set:set,strings:false,point:-1}
      }
      var single=classSetCharacter();
      return {set:leaf({ranges:[[single,single]],strings:[]}),strings:false,point:single}
    }
    // After an opening [: the class up to and including its ], as
    // {set, strings} (strings: whether it MayContainStrings).
    function nestedClass(){
      var negated=pattern[at]==='^';
      if(negated)at++;
      var contents=classContents();
      if(pattern[at++]!==']')error();
      if(!negated)return contents;
      if(contents.strings)error();
      return {set:setComplement(contents.set,ignoreSets),strings:false}
    }
    function classContents(){
      if(pattern[at]===']')return {set:{ranges:[],strings:[]},strings:false};
      var item=classSetOperand(),set=item.set,may=item.strings;
      var range=item.point>=0&&pattern[at]==='-'&&pattern[at+1]!=='-';
      if(!range&&(pattern[at]==='&'&&pattern[at+1]==='&'||pattern[at]==='-'&&pattern[at+1]==='-')){
        // ClassIntersection or ClassSubtraction: operands (no ranges) joined
        // by one operator.
        var operator=pattern[at];
        while(pattern[at]===operator&&pattern[at+1]===operator){
          at+=2;
          if(operator==='&'&&pattern[at]==='&')error();
          var operand=classSetOperand();
          if(operator==='&'){set=setIntersect(set,operand.set);may=may&&operand.strings}
          else set=setSubtract(set,operand.set)
        }
        if(pattern[at]!==']')error();
        return {set:set,strings:may}
      }
      // ClassUnion of operands and ranges.
      set={ranges:[],strings:[]};
      for(;;){
        if(item.point>=0&&pattern[at]==='-'){
          at++;
          var last=classSetCharacter();
          if(item.point>last)error();
          item={set:leaf({ranges:[[item.point,last]],strings:[]}),strings:false}
        }
        set=setUnion(set,item.set);may=may||item.strings;
        if(pattern[at]===']')return {set:set,strings:may};
        item=classSetOperand()
      }
    }
    /*}@@UNICODE_SETS*/
    function decimal(){
      var n=0,seen=false;
      while(at<pattern.length&&digit(pattern[at])){seen=true;n=n*10+(charCodeAt(pattern,at)-48);at++}
      return seen?n:-1
    }
    function escaped(){
      if(at>=pattern.length)error();
      var c=pattern[at++];
      if((c==='p'||c==='P')&&isUnicode(flags)){
        if(pattern[at++]!=='{')error();
        var begin=at;
        while(at<pattern.length&&pattern[at]!=='}')at++;
        if(at===begin||pattern[at]!=='}')error();
        var property=slice(pattern,begin,at++);
        /*@@UNICODE_SETS{*/
        // A property of strings: only \p, only in v mode.
        if(isStringProperty(property)){
          if(!unicodeSets||c==='P')error();
          return classSetNode(leaf(stringPropertySet(property)))
        }
        // v mode with ignore case: \P is the complement of the folded
        // property, over the code points that folding leaves unchanged.
        if(ignoreSets&&c==='P')return classSetNode(setComplement(foldSet({ranges:propertyRanges(property),strings:[]}),true));
        /*}@@UNICODE_SETS*/
        return {kind:'property',value:propertyRanges(property),negated:c==='P'}
      }
      if(c==='d'||c==='D'||c==='w'||c==='W'||c==='s'||c==='S')return {kind:'classEscape',value:c};
      if(c==='b'||c==='B')return {kind:'boundary',value:c};
      if(c==='n')return {kind:'char',value:'\n'};
      if(c==='r')return {kind:'char',value:'\r'};
      if(c==='t')return {kind:'char',value:'\t'};
      if(c==='v')return {kind:'char',value:'\v'};
      if(c==='f')return {kind:'char',value:'\f'};
      if(c==='0'){
        if(isUnicode(flags)&&digit(pattern[at]))error();
        var octal=0,used=1;
        while(!isUnicode(flags)&&used<3&&pattern[at]>='0'&&pattern[at]<='7'){
          octal=octal*8+charCodeAt(pattern,at++)-48;used++
        }
        return {kind:'char',value:String.fromCharCode(octal)}
      }
      if(c==='c'){
        var control=charCodeAt(pattern,at);
        if(control>=65&&control<=90||control>=97&&control<=122){at++;return {kind:'char',value:String.fromCharCode(control%32)}}
        if(isUnicode(flags))error();
        at--;return {kind:'char',value:'\\'} // Annex B.1.4: \\ [lookahead = c]
      }
      if(c==='x'||c==='u'){
        if(c==='u'&&isUnicode(flags)&&pattern[at]==='{'){
          at++;
          var codePoint=0,digits=0;
          while(at<pattern.length&&pattern[at]!=='}'){
            var hex=charCodeAt(pattern,at++);
            if(hex>=48&&hex<=57)hex-=48;
            else if(hex>=65&&hex<=70)hex-=55;
            else if(hex>=97&&hex<=102)hex-=87;
            else error();
            codePoint=codePoint*16+hex;
            digits++;
            if(codePoint>0x10ffff)error()
          }
          if(digits===0||pattern[at]!=='}')error();
          at++;
          return {kind:'char',value:String.fromCodePoint(codePoint)}
        }
        var count=c==='x'?2:4,n=0;
        if(!isUnicode(flags)){
          var valid=true;
          for(var probe=0;probe<count;probe++){
            var digitCode=charCodeAt(pattern,at+probe);
            if(!(digitCode>=48&&digitCode<=57||digitCode>=65&&digitCode<=70||digitCode>=97&&digitCode<=102))valid=false
          }
          if(!valid)return {kind:'char',value:c}
        }
        for(var j=0;j<count;j++){
          if(at>=pattern.length)error();
          var k=charCodeAt(pattern,at++);
          if(k>=48&&k<=57)k-=48;
          else if(k>=65&&k<=70)k-=55;
          else if(k>=97&&k<=102)k-=87;
          else error();
          n=n*16+k
        }
        // Unicode mode: \uLEAD\uTRAIL is one code point (RegExpUnicodeEscapeSequence).
        if(c==='u'&&n>=0xd800&&n<=0xdbff&&isUnicode(flags)&&pattern[at]==='\\'&&pattern[at+1]==='u'){
          var trail=0,ok=true;
          for(var place=0;place<4;place++){
            var d=charCodeAt(pattern,at+2+place);
            if(d>=48&&d<=57)d-=48;else if(d>=65&&d<=70)d-=55;else if(d>=97&&d<=102)d-=87;else{ok=false;break}
            trail=trail*16+d
          }
          if(ok&&trail>=0xdc00&&trail<=0xdfff){at+=6;return {kind:'char',value:String.fromCharCode(n,trail)}}
        }
        return {kind:'char',value:String.fromCharCode(n)}
      }
      if(c==='k'&&pattern[at]==='<'){
        if(!isUnicode(flags)&&!hasNamedGroup)return {kind:'char',value:'k'};
        at++;
        var name=groupName();
        return {kind:'namedBackref',value:name}
      }
      if(c==='k'&&hasNamedGroup)error();
      if(c>='1'&&c<='9'){
        var number=charCodeAt(c,0)-48,probe=at;
        while(probe<pattern.length&&digit(pattern[probe]))number=number*10+(charCodeAt(pattern,probe++)-48);
        if(number<=totalGroups){at=probe;return {kind:'backref',value:number}}
        if(isUnicode(flags))error();
        if(c==='8'||c==='9')return {kind:'char',value:c};
        var octal=charCodeAt(c,0)-48,limit=octal<=3?3:2,used=1;
        while(used<limit&&pattern[at]>='0'&&pattern[at]<='7'){
          octal=octal*8+charCodeAt(pattern,at++)-48;used++
        }
        return {kind:'char',value:String.fromCharCode(octal)}
      }
      if(isUnicode(flags)&&indexOf('^$\\.*+?()[]{}|/',c)<0)error();
      return {kind:'char',value:c}
    }
    function atom(){
      if(at>=pattern.length)error();
      var c=pattern[at++];
      if(c==='\\')return escaped();
      if(c==='.')return {kind:'dot'};
      if(c==='^'||c==='$')return {kind:'anchor',value:c};
      if(c==='('){
        var capture=0,name=undefined,look=undefined,add=0,remove=0;
        if(pattern[at]==='?'&&pattern[at+1]===':')at+=2;
        else if(pattern[at]==='?'&&pattern[at+1]!==undefined&&indexOf('ims-',pattern[at+1])>=0){
          // Modifiers (?ims-ims:...): bits 1 i, 2 m, 4 s; each flag at most once.
          var removing=false;at++;
          for(;;){
            var flag=pattern[at++];
            if(flag===':')break;
            if(flag==='-'&&!removing){removing=true;continue}
            var bit=flag==='i'?1:flag==='m'?2:flag==='s'?4:0;
            if(bit===0||(add|remove)&bit)error();
            if(removing)remove|=bit;else add|=bit
          }
          if(add===0&&remove===0)error();
          modifiers=true
        }
        else if(pattern[at]==='?'&&(pattern[at+1]==='='||pattern[at+1]==='!')){
          look={behind:false,positive:pattern[at+1]==='='};at+=2
        }
        else if(pattern[at]==='?'&&pattern[at+1]==='<'&&(pattern[at+2]==='='||pattern[at+2]==='!')){
          look={behind:true,positive:pattern[at+2]==='='};at+=3
        }
        else{
          if(pattern[at]==='?'&&pattern[at+1]==='<'){
            at+=2;
            name=groupName()
          }
          capture=++groups;
          if(name!==undefined){
            append(names,{name:name,index:capture});
            var copy=[];for(var i=0;i<path.length;i++)append(copy,path[i]);
            append(paths,copy)
          }
        }
        var inner=disjunction();
        if(pattern[at]!==')')error();
        at++;
        if(look!==undefined)return {kind:'look',value:inner,behind:look.behind,positive:look.positive};
        if(add|remove)return {kind:'group',value:inner,capture:0,add:add,remove:remove};
        return {kind:'group',value:inner,capture:capture}
      }
      /*@@UNICODE_SETS{*/if(c==='['&&unicodeSets)return classSetNode(nestedClass().set);/*}@@UNICODE_SETS*/
      if(c==='['){
        var start=at,escapedClass=false;
        while(at<pattern.length){
          var k=pattern[at++];
          if(k===']'&&!escapedClass){var body=slice(pattern,start,at-1);return {kind:'class',value:parseClass(body)}}
          if(k==='\\'&&!escapedClass)escapedClass=true;
          else escapedClass=false
        }
        error()
      }
      if(c==='*'||c==='+'||c==='?'||(isUnicode(flags)&&(c==='{'||c==='}'||c===']')))error();
      if(c==='{'){
        var probe=at,seen=false;
        while(digit(pattern[probe])){probe++;seen=true}
        if(seen){
          if(pattern[probe]===','){probe++;while(digit(pattern[probe]))probe++}
          if(pattern[probe]==='}')error()
        }
      }
      if(isUnicode(flags)&&charCodeAt(c,0)>=0xd800&&charCodeAt(c,0)<=0xdbff&&at<pattern.length){
        var trail=charCodeAt(pattern,at);
        if(trail>=0xdc00&&trail<=0xdfff)c+=pattern[at++]
      }
      return {kind:'char',value:c}
    }
    function sequence(){
      var items=[];
      while(at<pattern.length&&pattern[at]!==')'&&pattern[at]!=='|'){
        var node=atom(),c=pattern[at],min=0,max=-1,quantified=false;
        if(c==='*'){min=0;max=Infinity;quantified=true;at++}
        else if(c==='+'){min=1;max=Infinity;quantified=true;at++}
        else if(c==='?'){min=0;max=1;quantified=true;at++}
        else if(c==='{'){
          var save=at;at++;
          min=decimal();
          if(min<0){at=save}
          else{
            max=min;
            if(pattern[at]===','){at++;max=decimal();if(max<0)max=Infinity}
            if(pattern[at]!=='}')error();
            at++;if(max<min)error();quantified=true
          }
        }
        if(quantified){
          if(node.kind==='look'&&(node.behind||isUnicode(flags)))error();
          var lazy=pattern[at]==='?';
          if(lazy)at++;
          node={kind:'repeat',value:node,min:min,max:max,lazy:lazy}
        }
        append(items,node)
      }
      return {kind:'sequence',value:items}
    }
    function disjunction(){
      append(path,disjunctions++);append(path,0);
      var branches=[sequence()];
      while(pattern[at]==='|'){at++;path[path.length-1]++;append(branches,sequence())}
      path.length-=2;
      return branches.length===1?branches[0]:{kind:'alternative',value:branches}
    }
    var tree=disjunction();
    if(at!==pattern.length)error();
    // ES2025 duplicate named groups: one name may repeat only in different
    // branches of a disjunction, where both groups can never participate.
    for(var i=1;i<names.length;i++)for(var j=0;j<i;j++)if(names[j].name===names[i].name){
      var left=paths[j],right=paths[i],place=0;
      while(place<left.length&&place<right.length&&left[place]===right[place]&&left[place+1]===right[place+1])place+=2;
      if(place>=left.length||place>=right.length||left[place]!==right[place]||left[place+1]===right[place+1])error()
    }
    function validateReferences(node){
      if(node.kind==='backref'){
        if(isUnicode(flags)&&node.value>groups)error()
      }else if(node.kind==='namedBackref'){
        var found=false;
        for(var i=0;i<names.length;i++)if(names[i].name===node.value)found=true;
        if(!found)error()
      }else if(node.kind==='group'||node.kind==='look'||node.kind==='repeat')validateReferences(node.value);
      else if(node.kind==='sequence'||node.kind==='alternative'){
        for(var i=0;i<node.value.length;i++)validateReferences(node.value[i])
      }
    }
    validateReferences(tree);
    var globalFlag=indexOf(flags,'g')>=0,hasIndices=indexOf(flags,'d')>=0;
    var compiled={tree:tree,groups:groups,flags:flags,names:names,prefix:null,anchored:false,firstUnits:undefined,literals:undefined,literalUnits:undefined,literalLast:0,whole:false,modifiers:modifiers,nonAsciiClass:false,digitCapture:null,
      updatesLastIndex:globalFlag||indexOf(flags,'y')>=0,hasIndices:hasIndices,
      matchUnicode:globalFlag&&!hasIndices?isUnicode(flags):null};
    // A pattern whose every alternative starts with ^ (without the m flag) can
    // only match at index 0: search tries no other start position.
    if(indexOf(flags,'m')<0)compiled.anchored=startsAnchored(tree);
    // A pattern that starts with a literal (outside ignore-case and unicode
    // mode) can only match where that literal occurs: execute skips ahead
    // with indexOf instead of trying every position.
    if(indexOf(flags,'i')<0&&!isUnicode(flags)&&!modifiers){
      // The whole literal run at the start ('abc' of /abc(\d+)/), so that
      // indexOf skips the positions where only the first character matches.
      var literal=literalPrefix(tree);
      if(literal.text!=='')compiled.prefix=literal.text;
      // The literal strings every match starts with, through alternations
      // ('ERROR [', 'WARN [' for /(?:ERROR|WARN) \[\w+\]/): search rejects
      // a candidate that starts with none of them without running the
      // matcher. When they are the whole pattern and it has no groups, the
      // first one (in the order backtracking tries them) present at a
      // position is the match there, and run is not needed at all.
      var set=literalSet(tree);
      if(set.strings!==null&&(set.strings.length>1||set.whole)){
        var usable=true;
        for(var l=0;l<set.strings.length;l++)if(set.strings[l]==='')usable=false;
        if(usable){
          compiled.literals=set.strings;compiled.whole=set.whole&&groups===0;
          // Two code units every string has (the second and the last of the
          // shortest) reject most candidates before a startsWith per string.
          var shortest=set.strings[0].length;
          for(var l=1;l<set.strings.length;l++)if(set.strings[l].length<shortest)shortest=set.strings[l].length;
          if(shortest>=2){
            var units=[];
            for(var l=0;l<set.strings.length;l++){append(units,charCodeAt(set.strings[l],1));append(units,charCodeAt(set.strings[l],shortest-1))}
            compiled.literalUnits=units;compiled.literalLast=shortest-1
          }
        }
      }
    }
    // Otherwise a pattern whose matches must start with one of at most eight
    // code units skips to the next of them with the native scan (#258).
    if(compiled.prefix===null&&!compiled.anchored){
      var unicodeMode=isUnicode(flags),units=firstUnits(tree,modifiers||indexOf(flags,'i')>=0,unicodeMode);
      // In unicode mode a match never starts inside a surrogate pair, but the
      // scan would stop at the trailing half of one: such sets are not used.
      var usable=!units.nullable&&units.set!==null&&units.set.length>0;
      for(var u=0;usable&&unicodeMode&&u<units.set.length;u++)if(units.set[u]>=0xdc00&&units.set[u]<=0xdfff)usable=false;
      if(usable){
        var text='';
        for(var u=0;u<units.set.length;u++)text+=String.fromCharCode(units.set[u]);
        compiled.firstUnits=text
      }
    }
    // A lone class without any ASCII member cannot match an ASCII
    // subject. Keep small first-unit sets on the existing native scan.
    if(nativeAscii!==null&&compiled.firstUnits===undefined&&!modifiers&&
       tree.kind==='sequence'&&tree.value.length===1&&tree.value[0].kind==='class'){
      var ascii=tree.value[0].value.ascii;
      compiled.nonAsciiClass=ascii!==null&&(ascii[0]|ascii[1]|ascii[2]|ascii[3])===0
    }
    compiled.digitCapture=digitCaptureShape(compiled);
    return compiled
  }
  // The literal characters every match of node starts with: {text, whole},
  // whole when node is nothing but those characters (a following node then
  // continues the run).
  function literalPrefix(node){
    if(node.kind==='char')return {text:node.value,whole:true};
    if(node.kind==='group')return literalPrefix(node.value);
    if(node.kind==='sequence'){
      var text='';
      for(var i=0;i<node.value.length;i++){
        var part=literalPrefix(node.value[i]);
        text+=part.text;
        if(!part.whole)return {text:text,whole:false}
      }
      return {text:text,whole:true}
    }
    return {text:'',whole:false}
  }
  // The literal strings a match of node starts with, in the order
  // backtracking tries them: {strings, whole}, whole when the matches of
  // node are exactly these strings (a following node then extends each of
  // them). strings is null past sixteen strings.
  function literalSet(node){
    var kind=node.kind;
    if(kind==='char')return {strings:[node.value],whole:true};
    if(kind==='group')return literalSet(node.value);
    if(kind==='alternative'){
      var strings=[],whole=true;
      for(var i=0;i<node.value.length;i++){
        var part=literalSet(node.value[i]);
        if(part.strings===null||strings.length+part.strings.length>16)return {strings:null,whole:false};
        for(var j=0;j<part.strings.length;j++)append(strings,part.strings[j]);
        if(!part.whole)whole=false
      }
      if(strings.length===0)return {strings:[''],whole:false};
      return {strings:strings,whole:whole}
    }
    if(kind==='sequence'){
      var result={strings:[''],whole:true};
      for(var i=0;i<node.value.length&&result.whole;i++){
        var part=literalSet(node.value[i]);
        if(part.strings===null||result.strings.length*part.strings.length>16)return {strings:result.strings,whole:false};
        var joined=[];
        for(var a=0;a<result.strings.length;a++)for(var b=0;b<part.strings.length;b++)append(joined,result.strings[a]+part.strings[b]);
        result={strings:joined,whole:part.whole}
      }
      return result
    }
    return {strings:[''],whole:false}
  }
  // The code units a match of node can start with: {set, nullable}. set is
  // null when it is unknown or has more than eight units; nullable when the
  // node can match the empty string (a following node may then supply the
  // first unit). Zero-width assertions are nullable with an empty set.
  function firstUnits(node,ignore,unicode){
    var kind=node.kind;
    if(kind==='char')return {set:charUnits(charCodeAt(node.value,0),ignore,unicode),nullable:false};
    if(kind==='class'){
      if(node.value.inverted)return {set:null,nullable:false};
      var set=[],items=node.value.items;
      for(var i=0;i<items.length&&set!==null;i++){
        var item=items[i];
        /*@@UNICODE_SETS{*/
        if(item.ranges!==undefined){
          // A v-mode set: its code points, when there are few of them.
          if(rangeSize(item.ranges)>8)set=null;
          else for(var r=0;r<item.ranges.length&&set!==null;r++)for(var p=item.ranges[r][0];p<=item.ranges[r][1]&&set!==null;p++)set=unionUnits(set,charUnits(leadUnit(p),ignore,unicode))
        }
        else /*}@@UNICODE_SETS*/
        if(item.set||item.range&&(item.to-item.from>7||ignore))set=null;
        else if(item.range){for(var p=item.from;p<=item.to&&set!==null;p++)set=unionUnits(set,charUnits(leadUnit(p),ignore,unicode))}
        else set=unionUnits(set,charUnits(leadUnit(item.point),ignore,unicode))
      }
      return {set:set,nullable:false}
    }
    if(kind==='group')return firstUnits(node.value,ignore,unicode);
    if(kind==='anchor'||kind==='boundary'||kind==='look')return {set:[],nullable:true};
    if(kind==='repeat'){
      var inner=firstUnits(node.value,ignore,unicode);
      return {set:inner.set,nullable:inner.nullable||node.min===0}
    }
    if(kind==='sequence'||kind==='alternative'){
      var result={set:[],nullable:kind==='sequence'};
      for(var i=0;i<node.value.length;i++){
        var part=firstUnits(node.value[i],ignore,unicode);
        result.set=result.set===null||part.set===null?null:unionUnits(result.set,part.set);
        if(kind==='sequence'){if(!part.nullable){result.nullable=false;break}}
        else if(part.nullable)result.nullable=true
      }
      if(kind==='alternative'&&node.value.length===0)result.nullable=true;
      return result
    }
    return {set:null,nullable:true}
  }
  // The code units a character (given by its first unit) can match under the
  // flags, or null. Ignore case
  // is handled for ASCII only: in legacy mode no other character
  // canonicalizes to an ASCII one, and in unicode mode only K (KELVIN SIGN)
  // and S (LATIN SMALL LETTER LONG S) fold onto ASCII letters.
  function leadUnit(point){return point>0xffff?0xd800+((point-0x10000)>>10):point}
  function charUnits(unit,ignore,unicode){
    if(!ignore)return [unit];
    if(unit>=128)return null;
    var lower=unit|32;
    if(lower<97||lower>122)return [unit];
    var units=[lower,lower-32];
    if(unicode&&lower===107)append(units,0x212a);
    if(unicode&&lower===115)append(units,0x17f);
    return units
  }
  function unionUnits(set,more){
    if(set===null||more===null)return null;
    var result=arraySlice.call(set);
    for(var i=0;i<more.length;i++){
      var known=false;
      for(var j=0;j<result.length;j++)if(result[j]===more[i])known=true;
      if(!known){if(result.length===8)return null;append(result,more[i])}
    }
    return result
  }
  function startsAnchored(node){
    if(node.kind==='anchor')return node.value==='^';
    if(node.kind==='sequence')return node.value.length>0&&startsAnchored(node.value[0]);
    if(node.kind==='group')return !(node.add&2)&&startsAnchored(node.value);
    if(node.kind==='alternative'){
      for(var i=0;i<node.value.length;i++)if(!startsAnchored(node.value[i]))return false;
      return true
    }
    return false
  }
  // Matching runs as a small backtracking program on explicit stacks: no
  // native recursion per character (long inputs cannot exhaust the stack) and
  // no step limit (the specification has none). assemble translates the
  // parsed tree once per compiled pattern.
  //
  // Instructions (operands follow the opcode):
  //   0 MATCH
  //   1..7 atom kind: datum, dir. 1 literal, 2 dot, 3 class, 4 class escape,
  //     5 property, 6 one code unit, 7 any code unit but one.
  //   8 SPLIT first, second   9 JMP target
  //   10 SAVE register        11 GROUP_END group, register, dir
  //   12 ^  13 $  14 \b  15 \B  16 BACKREF group, dir
  //   17 LOOK positive, body, continuation (body ends with MATCH)
  //   18 REPEAT_INIT r
  //   19 REPEAT r, min, max, greedy, clearFrom, clearTo, body, exit
  //   21 REPEAT_ENTER (same operands; resumed after a lazy repeat skipped)
  //   20 REPEAT_END r, min, head
  //   22 SIMPLE_REPEAT kind, datum, dir, min, max, greedy, width (0 = varies)
  //   23 BACKREF_ANY count, group..., dir (a duplicate name: the group that
  //     participated, empty when none did)
  //   26 MODE bits (1 i, 2 m, 4 s): only in patterns with modifier groups,
  //     before every instruction that depends on these flags.
  //   27 STRINGS datum, dir (the strings of a v-mode class, longest first)
  //   28 GUARDED_SPLIT bit, second (fall through unless the bit is set)
  // Registers: 2*group and 2*group+1 hold capture bounds; group start
  // positions and repeat counters follow.
  var NONE=4294967295;
  function modeOf(flags){return (indexOf(flags,'i')>=0?1:0)|(indexOf(flags,'m')>=0?2:0)|(indexOf(flags,'s')>=0?4:0)}
  // MODE: the flags of the instruction that follows. modeFrame is a lazy
  // simple repeat's choice point kind, which carries the mode to its resumption.
  function setMode(bits){ignore=(bits&1)!==0;multiline=(bits&2)!==0;dotAll=(bits&4)!==0;modeFrame=2|32|bits<<2}
  // A mandatory run of two literal code units suffices to rule out a
  // branch when the pair is absent anywhere in this subject. Never descend
  // through assertions, optional nodes or repeated atoms to find a pair.
  function literalPair(sequence,from){
    var items=sequence.value;
    for(var i=from;i+1<items.length;i++){
      if(items[i].kind==='char'&&items[i+1].kind==='char')
        return items[i].value+items[i+1].value
    }
    return null
  }
  // Limit work to expensive alternatives with an unbounded leading repeat.
  // For a mandatory following disjunction every arm must supply a pair.
  function branchPairs(sequence){
    var items=sequence.value;
    if(items.length<2||items[0].kind!=='repeat'||items[0].max!==Infinity)return null;
    var pair=literalPair(sequence,1);
    if(pair!==null)return [pair];
    if(items[1].kind!=='group'||items[1].value.kind!=='alternative')return null;
    var arms=items[1].value.value;
    if(arms.length>8)return null;
    var pairs=[];
    for(var i=0;i<arms.length;i++){
      var part=literalPair(arms[i],0);
      if(part===null)return null;
      append(pairs,part)
    }
    return pairs
  }
  // Transpose fixed-width class alternatives into one byte per column
  // and ASCII unit. Bit i means arm i accepts this unit in this column.
  // Shorter alternatives accept any suffix (including sentinel 128 at EOF).
  function classAlternatives(tree){
    var arms=tree.value;
    if(arms.length>8)return null;
    var rows=[],widths=[],width=0;
    for(var i=0;i<arms.length;i++){
      var items=arms[i].value,row=[];
      for(var j=0;j<items.length;j++){
        var atom=items[j],count=1;
        if(atom.kind==='repeat'){
          if(atom.min!==atom.max||atom.min<1)return null;
          count=atom.min;atom=atom.value
        }
        if(atom.kind!=='class'||atom.value.ascii===null||row.length+count>4)return null;
        while(count-->0)append(row,atom.value.ascii)
      }
      if(row.length===0)return null;
      if(row.length>width)width=row.length;
      append(rows,row);append(widths,row.length)
    }
    var table=new ByteArray(width*129);
    for(var col=0;col<width;col++){
      var base=col*129;
      for(var a=0;a<arms.length;a++){
        var bit=1<<a;
        if(col>=widths[a]){
          for(var k=0;k<=128;k++)table[base+k]|=bit
        }else{
          var bits=rows[a][col];
          for(var u=0;u<128;u++)if(bits[u>>>5]&(1<<(u&31)))table[base+u]|=bit
        }
      }
    }
    return {table:table,width:width,widths:widths}
  }
  function assemble(compiled){
    var flags=compiled.flags,ignore=indexOf(flags,'i')>=0,unicode=isUnicode(flags);
    var code=[],data=[],probes=null,guardedArms=0,registers=compiled.groups*2+2,mode=modeOf(flags);
    function emit(value){append(code,value)}
    function scoped(){if(compiled.modifiers){emit(26);emit(mode)}}
    function datum(value){append(data,value);return data.length-1}
    function captureRange(node,range){
      var k=node.kind;
      if(k==='group'){
        if(node.capture!==0){if(node.capture<range[0])range[0]=node.capture;if(node.capture>range[1])range[1]=node.capture}
        captureRange(node.value,range)
      }else if(k==='sequence'||k==='alternative'){
        for(var i=0;i<node.value.length;i++)captureRange(node.value[i],range)
      }else if(k==='repeat'||k==='look')captureRange(node.value,range)
    }
    // [kind, datum, width] for a node that matches one character, or null.
    function atomOf(node){
      var k=node.kind;
      if(k==='char'){
        if(!(mode&1)&&node.value.length===1)return [6,charCodeAt(node.value,0),1];
        return [1,datum(node.value),node.value.length]
      }
      if(k==='dot')return [2,0,unicode?0:1];
      if(k==='class'){
        var spec=node.value;
        if(!unicode&&!(mode&1)&&spec.items.length===1&&!spec.items[0].set&&!spec.items[0].range)return [spec.inverted?7:6,spec.items[0].point,1];
        return [3,datum(spec),unicode?0:1]
      }
      if(k==='classEscape')return [4,datum(node.value),unicode?0:1];
      if(k==='property')return [5,datum({ranges:node.value,negated:node.negated}),0];
      return null
    }
    function gen(node,dir){
      var k=node.kind,i;
      if(k==='sequence'){
        for(i=0;i<node.value.length;i++)gen(node.value[dir<0?node.value.length-1-i:i],dir);
        return
      }
      if(k==='alternative'){
        var jumps=[];
        for(i=0;i<node.value.length;i++){
          if(i===node.value.length-1){gen(node.value[i],dir);break}
          var split=code.length;
          var pairs=node===compiled.tree&&i<8&&!compiled.modifiers&&!ignore&&!unicode?branchPairs(node.value[i]):null;
          if(pairs===null){emit(8);emit(split+3);emit(0)}
          else{
            guardedArms|=1<<i;
            if(probes===null)probes=[];
            emit(28);emit(1<<probes.length);emit(0);append(probes,pairs)
          }
          gen(node.value[i],dir);
          append(jumps,code.length);emit(9);emit(0);
          code[split+2]=code.length
        }
        for(i=0;i<jumps.length;i++)code[jumps[i]+1]=code.length;
        return
      }
      if(k==='group'){
        if(node.capture===0){
          var outer=mode;mode=(mode|node.add)&~node.remove;
          gen(node.value,dir);mode=outer;return
        }
        var register=registers++;
        emit(10);emit(register);gen(node.value,dir);emit(11);emit(node.capture);emit(register);emit(dir);
        return
      }
      if(k==='look'){
        var look=code.length;
        emit(17);emit(node.positive?1:0);emit(look+4);emit(0);
        gen(node.value,node.behind?-1:1);emit(0);
        code[look+3]=code.length;
        return
      }
      if(k==='anchor'){scoped();emit(node.value==='^'?12:13);return}
      if(k==='boundary'){scoped();emit(node.value==='b'?14:15);return}
      if(k==='backref'||k==='namedBackref'){
        var index=node.value;
        if(k==='namedBackref'){
          var indices=[];
          for(i=0;i<compiled.names.length;i++)if(compiled.names[i].name===node.value)append(indices,compiled.names[i].index);
          if(indices.length>1){
            emit(23);emit(indices.length);for(i=0;i<indices.length;i++)emit(indices[i]);emit(dir);
            return
          }
          index=indices[0]
        }
        scoped();emit(16);emit(index);emit(dir);
        return
      }
      if(k==='repeat'){
        var min=node.min>=NONE?NONE-1:node.min,max=node.max>=NONE?NONE:node.max;
        var simple=atomOf(node.value);
        if(simple!==null){
          scoped();emit(22);emit(simple[0]);emit(simple[1]);emit(dir);emit(min);emit(max);emit(node.lazy?0:1);emit(simple[2]);
          return
        }
        var range=[NONE,0];captureRange(node.value,range);
        var counter=registers;registers+=2;
        emit(18);emit(counter);
        var head=code.length,operands=[counter,min,max,node.lazy?0:1,range[0],range[1],head+18,0];
        emit(19);for(i=0;i<8;i++)emit(operands[i]);
        emit(21);for(i=0;i<8;i++)emit(operands[i]);
        gen(node.value,dir);
        emit(20);emit(counter);emit(min);emit(head);
        code[head+8]=code.length;code[head+17]=code.length;
        return
      }
      /*@@UNICODE_SETS{*/if(k==='strings'){emit(27);emit(datum({strings:node.value,forward:null,backward:null}));emit(dir);return}/*}@@UNICODE_SETS*/
      var single=atomOf(node);
      scoped();emit(single[0]);emit(single[1]);emit(dir)
    }
    gen(compiled.tree,1);emit(0);
    var warmChoices=!ignore&&!unicode&&!compiled.modifiers&&!compiled.groups&&compiled.tree.kind==='alternative'&&compiled.firstUnits===undefined;
    return {choices:null,choiceCalls:warmChoices?0:4,code:code,data:data,probes:probes,guardedArms:guardedArms,warm:0,cache:null,stateSize:registers,ignore:ignore,unicode:unicode,dotAll:indexOf(flags,'s')>=0,multiline:indexOf(flags,'m')>=0}
  }
  var registerPool=new PositionArray(64),undoPool=new PositionArray(256),framePool=new PositionArray(384);
  // State of the match in progress. Matching never runs user code, so
  // execute is not reentered and the helpers below can share it instead of
  // being recreated as closures on every call.
  var excludedBranches=0,input,length=0,ignore=false,unicode=false,dotAll=false,multiline=false,modeFrame=2,current=null;
  var code=null,data=null,state=null,undo=null,undoTop=0,frames=null,frameTop=0;
  function same(a,b){
    if(!ignore)return a===b;
    if(!unicode){
      if(a.length!==b.length)return false;
      for(var unit=0;unit<a.length;unit++)if(legacyCanonical(charCodeAt(a,unit))!==legacyCanonical(charCodeAt(b,unit)))return false;
      return true
    }
    var left=0,right=0;
    while(left<a.length&&right<b.length){
      var first=a.codePointAt(left),second=b.codePointAt(right);
      if(foldPoint(first)!==foldPoint(second))return false;
      left+=first>0xffff?2:1;right+=second>0xffff?2:1
    }
    return left===a.length&&right===b.length
  }
  function word(c){
    if(c===undefined)return false;
    var n=unicode?c.codePointAt(0):charCodeAt(c,0);
    if(ignore&&unicode)n=foldPoint(n);
    return n>=48&&n<=57||n>=65&&n<=90||n>=97&&n<=122||n===95
  }
  // The same test on a code unit, for the single-unit modes.
  function escapedClassUnit(kind,n){
    var yes=false;
    if(kind==='d'||kind==='D')yes=n>=48&&n<=57;
    else if(kind==='w'||kind==='W')yes=n>=48&&n<=57||n>=65&&n<=90||n>=97&&n<=122||n===95;
    else yes=n>=9&&n<=13||n>=0x2000&&n<=0x200a||
      n===32||n===0xa0||n===0x1680||n===0x2028||n===0x2029||
      n===0x202f||n===0x205f||n===0x3000||n===0xfeff;
    return kind==='D'||kind==='W'||kind==='S'?!yes:yes
  }
  function escapedClass(kind,c){
    var n=charCodeAt(c,0),yes=false;
    if(kind==='d'||kind==='D')yes=n>=48&&n<=57;
    else if(kind==='w'||kind==='W')yes=word(c);
    else yes=n>=9&&n<=13||n>=0x2000&&n<=0x200a||
      n===32||n===0xa0||n===0x1680||n===0x2028||n===0x2029||
      n===0x202f||n===0x205f||n===0x3000||n===0xfeff;
    return kind==='D'||kind==='W'||kind==='S'?!yes:yes
  }
  function propertyContains(ranges,point,negated){
    var present=propertyMatch(ranges,point);
    if(negated?!present:present)return true;
    if(!ignore||!unicode)return false;
    var canonical=foldPoint(point);
    present=propertyMatch(ranges,canonical);
    if(negated?!present:present)return true;
    var alternates=foldAlternates(canonical);
    if(alternates!==undefined)for(var i=0;i<alternates.length;i++){
      present=propertyMatch(ranges,alternates[i]);
      if(negated?!present:present)return true
    }
    return false
  }
  function classMatch(spec,c){
    var yes=false,point=c.codePointAt(0);
    for(var i=0;i<spec.items.length;i++){
      var item=spec.items[i];
      /*@@UNICODE_SETS{*/// A v-mode set holds case-folded code points under ignore case.
      if(item.ranges!==undefined){if(propertyMatch(item.ranges,ignore?foldPoint(point):point))yes=true}
      else /*}@@UNICODE_SETS*/if(item.range){
        if(ignore&&unicode){
          var canonical=foldPoint(point),alternates=foldAlternates(canonical);
          if(canonical>=item.from&&canonical<=item.to)yes=true;
          if(alternates!==undefined)for(var j=0;j<alternates.length;j++)if(alternates[j]>=item.from&&alternates[j]<=item.to)yes=true
        }else{
          var current=ignore?legacyCanonical(point):point;
          var low=ignore?legacyCanonical(item.from):item.from;
          var high=ignore?legacyCanonical(item.to):item.to;
          if(current>=low&&current<=high)yes=true
        }
      }else if(item.set){
        if(item.escape!==undefined){if(escapedClass(item.escape,c))yes=true}
        else if(propertyContains(item.property,point,item.negated))yes=true
      }else if(same(c,String.fromCodePoint(item.point)))yes=true
    }
    return spec.inverted?!yes:yes
  }
  function grow(array,needed){
    var size=array.length*2;
    while(size<needed)size*=2;
    var bigger=new PositionArray(size);
    for(var i=0;i<array.length;i++)bigger[i]=array[i];
    return bigger
  }
  // Every register change is logged so a failed path can be undone.
  function set(index,value){
    if(undoTop+2>undo.length)undo=undoPool=grow(undo,undoTop+2);
    undo[undoTop]=index;undo[undoTop+1]=state[index];undoTop+=2;
    state[index]=value
  }
  function unwind(height){
    while(undoTop>height){undoTop-=2;state[undo[undoTop]]=undo[undoTop+1]}
  }
  /*@@UNICODE_SETS{*/
  // The strings of a STRINGS instruction that start (dir > 0) or end at pos,
  // by the code point there (case folded under ignore case), in their
  // longest-first order: built on first use.
  function stringsBucket(table,pos,dir){
    var point=dir>0?input.codePointAt(pos):lastPoint(input,pos);
    if(ignore)point=foldPoint(point);
    var buckets=dir>0?table.forward:table.backward;
    if(buckets===null){
      buckets=new Map();
      for(var i=0;i<table.strings.length;i++){
        var text=table.strings[i],key=dir>0?text.codePointAt(0):lastPoint(text,text.length),list=buckets.get(key);
        if(list===undefined){list=[];buckets.set(key,list)}
        append(list,text)
      }
      if(dir>0)table.forward=buckets;else table.backward=buckets
    }
    return buckets.get(point)
  }
  function lastPoint(text,end){
    var low=charCodeAt(text,end-1);
    if(low>=0xdc00&&low<=0xdfff&&end>=2){var high=charCodeAt(text,end-2);if(high>=0xd800&&high<=0xdbff)return text.codePointAt(end-2)}
    return low
  }
  // The first string of the bucket at pos, from index from on, that the
  // input has there: its index (stringsEnd is the position after it), or -1.
  var stringsEnd=0;
  function stringsFind(table,pos,dir,from){
    if(dir<0?pos<=0:pos>=length)return -1;
    var list=stringsBucket(table,pos,dir);
    if(list===undefined)return -1;
    for(var i=from;i<list.length;i++){
      var text=list[i],textLength=text.length,start=dir<0?pos-textLength:pos,equal=true;
      if(start<0||start+textLength>length)continue;
      if(ignore)equal=same(slice(input,start,start+textLength),text);
      else for(var u=0;u<textLength&&equal;u++)if(charCodeAt(input,start+u)!==charCodeAt(text,u))equal=false;
      if(!equal||splitsPair(start,start+textLength))continue;
      stringsEnd=pos+dir*textLength;
      return i
    }
    return -1
  }
  /*}@@UNICODE_SETS*/
  // Choice point: kind (0 plain, 1 greedy simple repeat, 2 lazy simple
  // repeat, 3 the next strings of a STRINGS instruction), pc, pos, undo
  // height, count (for 3: the index of the next string to try), position
  // after count atoms.
  function push(kind,pc,pos,count,after){
    if(frameTop+6>frames.length)frames=framePool=grow(frames,frameTop+6);
    frames[frameTop]=kind;frames[frameTop+1]=pc;frames[frameTop+2]=pos;frames[frameTop+3]=undoTop;
    frames[frameTop+4]=count;frames[frameTop+5]=after;frameTop+=6
  }
  function clearCaptures(from,to){
    for(var group=from;group<=to;group++){
      if(state[group*2]!==NONE)set(group*2,NONE);
      if(state[group*2+1]!==NONE)set(group*2+1,NONE)
    }
  }
  // One atom at pos in direction dir: the position after it, or -1.
  // Whether the input range [from, to) starts or ends inside a surrogate pair.
  function splitsPair(from,to){
    return isLead(from-1)&&isTrail(from)||isLead(to-1)&&isTrail(to)
  }
  function isLead(i){var c=i>=0&&i<length?charCodeAt(input,i):-1;return c>=0xd800&&c<=0xdbff}
  function isTrail(i){var c=i>=0&&i<length?charCodeAt(input,i):-1;return c>=0xdc00&&c<=0xdfff}
  function atom(kind,datum,pos,dir){
    if(dir<0?pos<=0:pos>=length)return -1;
    var unitIndex=dir<0?pos-1:pos,unit=charCodeAt(input,unitIndex);
    if(kind===6||kind===7){
      if(kind===6?unit!==datum:unit===datum)return -1;
      // Unicode mode reads code points: one unit never matches half of a pair.
      if(unicode&&splitsPair(unitIndex,unitIndex+1))return -1;
      return pos+dir
    }
    if(kind===1){
      var text=data[datum],textLength=text.length,from=dir<0?pos-textLength:pos;
      if(from<0||from+textLength>length)return -1;
      if(ignore){if(!same(slice(input,from,from+textLength),text))return -1}
      else for(var u=0;u<textLength;u++)if(charCodeAt(input,from+u)!==charCodeAt(text,u))return -1;
      if(unicode&&splitsPair(from,from+textLength))return -1;
      return pos+dir*textLength
    }
    if(kind===3&&!unicode&&!ignore&&unit<128){
      var mask=data[datum].ascii;
      if(mask!==null)return mask[unit>>>5]&(1<<(unit&31))?pos+dir:-1
    }
    var width=1,matched=false;
    if(unicode){
      if(dir<0&&pos>=2){
        var high=charCodeAt(input,pos-2);
        if(unit>=0xdc00&&unit<=0xdfff&&high>=0xd800&&high<=0xdbff)width=2
      }else if(dir>0&&unit>=0xd800&&unit<=0xdbff&&pos+1<length){
        var trail=charCodeAt(input,pos+1);
        if(trail>=0xdc00&&trail<=0xdfff)width=2
      }
    }
    if(kind===2)matched=dotAll||!(unit===10||unit===13||unit===0x2028||unit===0x2029);
    else if(kind===4)matched=unicode?escapedClass(data[datum],input[unitIndex]):escapedClassUnit(data[datum],unit);
    else if(kind===3)matched=classMatch(data[datum],width===1?input[unitIndex]:slice(input,dir<0?pos-2:pos,dir<0?pos:pos+2));
    else{
      var entry=data[datum],point=charCodeAt(input,dir<0?pos-width:pos);
      if(width===2)point=0x10000+(point-0xd800)*1024+(charCodeAt(input,dir<0?pos-1:pos+1)-0xdc00);
      var bitmap=entry.ranges.bitmap;
      if(!ignore&&bitmap!==undefined)matched=(bitmap[point]!==0)!==entry.negated;
      else matched=propertyContains(entry.ranges,point,entry.negated)
    }
    return matched?pos+dir*width:-1
  }
  // One code point back from p towards origin (unicode simple repeats).
  function stepBack(p,origin,dir){
    if(dir>0){
      if(p-2>=origin){
        var low=charCodeAt(input,p-1),high=charCodeAt(input,p-2);
        if(low>=0xdc00&&low<=0xdfff&&high>=0xd800&&high<=0xdbff)return p-2
      }
      return p-1
    }
    if(p+2<=origin){
      var lead=charCodeAt(input,p),tail=charCodeAt(input,p+1);
      if(lead>=0xd800&&lead<=0xdbff&&tail>=0xdc00&&tail<=0xdfff)return p+2
    }
    return p+1
  }
  function terminator(c){return c==='\n'||c==='\r'||c===' '||c===' '}
  // Runs the program from pc at pos: the end position, or -1 with every
  // register change since the call undone. Choice points left by a
  // successful run are dropped, which makes lookarounds atomic.
  function run(pc,pos){
    var base=frameTop,entryUndo=undoTop;
    for(;;){
      var op=code[pc];
      if(op===0){frameTop=base;return pos}
      if(op<=7){
        var next=atom(op,code[pc+1],pos,code[pc+2]);
        if(next>=0){pos=next;pc+=3;continue}
      }
      else if(op===8){push(0,code[pc+2],pos,0,0);pc=code[pc+1];continue}
      else if(op===9){pc=code[pc+1];continue}
      else if(op===26){setMode(code[pc+1]);pc+=2;continue}
      else if(op===10){set(code[pc+1],pos);pc+=2;continue}
      else if(op===11){
        var group=code[pc+1],begin=state[code[pc+2]];
        if(code[pc+3]<0){set(group*2,pos);set(group*2+1,begin)}else{set(group*2,begin);set(group*2+1,pos)}
        pc+=4;continue
      }
      else if(op===12){if(pos===0||multiline&&terminator(input[pos-1])){pc+=1;continue}}
      else if(op===13){if(pos===length||multiline&&terminator(input[pos])){pc+=1;continue}}
      else if(op===14||op===15){if((word(input[pos-1])!==word(input[pos]))===(op===14)){pc+=1;continue}}
      else if(op===16){
        var index=code[pc+1],refDir=code[pc+2];
        if(index<1||index>current.groups)throw new SyntaxError('Invalid backreference');
        var refBegin=state[index*2],refEnd=state[index*2+1];
        if(refBegin===NONE||refEnd===NONE){pc+=3;continue}
        var refLength=refEnd-refBegin,refStart=refDir<0?pos-refLength:pos;
        if(refStart>=0&&refStart+refLength<=length&&same(slice(input,refStart,refStart+refLength),slice(input,refBegin,refEnd))){
          pos+=refDir*refLength;pc+=3;continue
        }
      }
      else if(op===23){
        var refCount=code[pc+1],next=pc+refCount+3;
        refDir=code[next-1];refBegin=NONE;
        for(var r=0;r<refCount&&refBegin===NONE;r++){
          index=code[pc+2+r];
          if(state[index*2]!==NONE&&state[index*2+1]!==NONE){refBegin=state[index*2];refEnd=state[index*2+1]}
        }
        if(refBegin===NONE){pc=next;continue}
        refLength=refEnd-refBegin;refStart=refDir<0?pos-refLength:pos;
        if(refStart>=0&&refStart+refLength<=length&&same(slice(input,refStart,refStart+refLength),slice(input,refBegin,refEnd))){
          pos+=refDir*refLength;pc=next;continue
        }
      }
      else if(op===17){
        var lookUndo=undoTop,seen=run(code[pc+2],pos);
        if(code[pc+1]===1){if(seen>=0){pc=code[pc+3];continue}}
        else{if(seen<0){pc=code[pc+3];continue}unwind(lookUndo)}
      }
      else if(op===28){
        if(excludedBranches&code[pc+1])pc=code[pc+2];
        else{push(0,code[pc+2],pos,0,0);pc+=3}
        continue
      }
      else if(op===18){set(code[pc+1],0);pc+=2;continue}
      else if(op===19||op===21){
        var counter=code[pc+1],count=state[counter];
        if(op===19&&count>=code[pc+2]){
          var max=code[pc+3];
          if(max!==NONE&&count>=max){pc=code[pc+8];continue}
          if(code[pc+4]===1)push(0,code[pc+8],pos,0,0);
          else{push(0,pc+9,pos,0,0);pc=code[pc+8];continue}
        }
        clearCaptures(code[pc+5],code[pc+6]);
        set(counter+1,pos);pc=code[pc+7];continue
      }
      /*@@UNICODE_SETS{*/
      else if(op===27){
        var found=stringsFind(data[code[pc+1]],pos,code[pc+2],0);
        if(found>=0){push(3,pc,pos,found+1,0);pos=stringsEnd;pc+=3;continue}
      }
      /*}@@UNICODE_SETS*/
      else if(op===20){
        // An iteration past the minimum that matched the empty string fails.
        var endCounter=code[pc+1],done=state[endCounter];
        if(!(done>=code[pc+2]&&pos===state[endCounter+1])){set(endCounter,done+1);pc=code[pc+3];continue}
      }
      else{
        // Repeat of a single-character atom: take as many (greedy) or as few
        // (lazy) as possible, then give back or take more one at a time.
        var kind=code[pc+1],item=code[pc+2],dir=code[pc+3],min=code[pc+4],limit=code[pc+5],greedy=code[pc+6];
        var taken=0,at=pos;
        if(kind===5&&!ignore&&(dir<0?at:length-at)>1024)propertyBitmap(data[item].ranges);
        var most=greedy===1?limit:min;
        while(most===NONE||taken<most){var after=atom(kind,item,at,dir);if(after<0)break;at=after;taken++}
        if(taken>=min){
          if(greedy===1){if(taken>min)push(1,pc+8,pos,taken,at)}
          else if(limit===NONE||taken<limit)push(modeFrame,pc+8,pos,taken,at);
          pos=at;pc+=8;continue
        }
      }
      // Failure: resume at the newest choice point of this run.
      for(;;){
        if(frameTop===base){unwind(entryUndo);return -1}
        if(++backtracks>backtrackBudget&&switchToPike()){frameTop=base;unwind(entryUndo);return -2}
        frameTop-=6;
        var frameKind=frames[frameTop];
        unwind(frames[frameTop+3]);
        pc=frames[frameTop+1];pos=frames[frameTop+2];
        if(frameKind===0)break;
        /*@@UNICODE_SETS{*/
        if(frameKind===3){
          var retry=stringsFind(data[code[pc+1]],pos,code[pc+2],frames[frameTop+4]);
          if(retry<0)continue;
          push(3,pc,pos,retry+1,0);pos=stringsEnd;pc+=3;break
        }
        /*}@@UNICODE_SETS*/
        var have=frames[frameTop+4],reached=frames[frameTop+5];
        if(frameKind>2)setMode(frameKind>>2&7);
        var repeatKind=code[pc-7],repeatItem=code[pc-6],repeatDir=code[pc-5],repeatWidth=code[pc-1];
        if(frameKind===1){
          reached=repeatWidth!==0?reached-repeatDir*repeatWidth:stepBack(reached,pos,repeatDir);
          have--;
          if(have>code[pc-4])push(1,pc,pos,have,reached);
          pos=reached;break
        }
        var further=atom(repeatKind,repeatItem,reached,repeatDir);
        if(further<0)continue;
        have++;
        if(code[pc-3]===NONE||have<code[pc-3])push(modeFrame,pc,pos,have,further);
        pos=further;break
      }
    }
  }
  // Linear-time fallback (Pike VM). The backtracker above is exact but can
  // take exponential time ((a+)+b on a run of a's). After a budget of
  // backtracking steps, a pattern without backreferences or lookarounds,
  // whose optional iterations cannot match the empty string, and outside
  // unicode mode (where every atom consumes one code unit) is
  // matched again by simulating all its paths in parallel: one list of
  // threads per input position, kept in priority order so the leftmost,
  // highest-priority match is the one backtracking would find, and each
  // instruction visited at most once per position, so the time is linear in
  // the input. Captures are per-thread registers.
  //
  // Instructions: 0 MATCH; 1-7 atom kind, datum; 8 SPLIT first, second;
  // 9 JMP target; 10 SAVE register; 11 GROUP_END group, register;
  // 12-15 assertions (as above); 23 CLEAR from, to (captures of an
  // iteration); 24 MARK register (iteration start); 25 PROGRESS register
  // (an iteration past the minimum that matched nothing fails).
  var backtrackBudget=1000000,backtracks=0;
  function pikeCompile(compiled){
    var flags=compiled.flags,ignore=indexOf(flags,'i')>=0;
    // Per-instruction flags (modifier groups) are not supported here.
    if(isUnicode(flags)||compiled.modifiers){/*@@DIAGNOSTICS{*/diagnosticCounts.pikeIneligible++;/*}@@DIAGNOSTICS*/return null}
    var code=[],pdata=[],registers=compiled.groups*2+2,limit=20000,ineligible=false;
    function emit(value){append(code,value)}
    function datum(value){append(pdata,value);return pdata.length-1}
    function range(node,out){
      var k=node.kind;
      if(k==='group'){if(node.capture!==0){if(node.capture<out[0])out[0]=node.capture;if(node.capture>out[1])out[1]=node.capture}range(node.value,out)}
      else if(k==='sequence'||k==='alternative'){for(var i=0;i<node.value.length;i++)range(node.value[i],out)}
      else if(k==='repeat'||k==='look')range(node.value,out)
    }
    // Whether a node can match the empty string. Threads are merged per
    // instruction and position, which is exact only when an iteration past
    // the minimum always consumes input: then its progress check never
    // decides, and two threads at the same place have the same future.
    function nullable(node){
      var k=node.kind,i;
      if(k==='char'||k==='dot'||k==='class'||k==='classEscape'||k==='property')return false;
      if(k==='sequence'){for(i=0;i<node.value.length;i++)if(!nullable(node.value[i]))return false;return true}
      if(k==='alternative'){for(i=0;i<node.value.length;i++)if(nullable(node.value[i]))return true;return false}
      if(k==='group')return nullable(node.value);
      if(k==='repeat')return node.min===0||nullable(node.value);
      return true
    }
    function gen(node){
      if(ineligible||code.length>limit){ineligible=true;return}
      var k=node.kind,i;
      if(k==='repeat'&&node.max>node.min&&nullable(node.value)){ineligible=true;return}
      if(k==='sequence'){for(i=0;i<node.value.length;i++)gen(node.value[i]);return}
      if(k==='alternative'){
        var jumps=[];
        for(i=0;i<node.value.length;i++){
          if(i===node.value.length-1){gen(node.value[i]);break}
          var split=code.length;emit(8);emit(split+3);emit(0);
          gen(node.value[i]);append(jumps,code.length);emit(9);emit(0);code[split+2]=code.length
        }
        for(i=0;i<jumps.length;i++)code[jumps[i]+1]=code.length;
        return
      }
      if(k==='group'){
        if(node.capture===0){gen(node.value);return}
        var register=registers++;emit(10);emit(register);gen(node.value);emit(11);emit(node.capture);emit(register);return
      }
      if(k==='anchor'){emit(node.value==='^'?12:13);return}
      if(k==='boundary'){emit(node.value==='b'?14:15);return}
      if(k==='look'||k==='backref'||k==='namedBackref'){ineligible=true;return}
      if(k==='repeat'){
        var min=node.min,max=node.max,lazy=node.lazy,captures=[NONE,0];range(node.value,captures);
        var clear=function(){if(captures[0]<=captures[1]){emit(23);emit(captures[0]);emit(captures[1])}};
        for(i=0;i<min;i++){clear();gen(node.value);if(ineligible)return}
        var mark=registers++;
        if(max===Infinity){
          var head=code.length;emit(8);emit(0);emit(0);
          var body=code.length;emit(24);emit(mark);clear();gen(node.value);emit(25);emit(mark);emit(9);emit(head);
          var exit=code.length;
          if(lazy){code[head+1]=exit;code[head+2]=body}else{code[head+1]=body;code[head+2]=exit}
          return
        }
        var exits=[];
        for(i=min;i<max;i++){
          var choice=code.length;emit(8);emit(0);emit(0);append(exits,choice);
          var start=code.length;emit(24);emit(mark);clear();gen(node.value);emit(25);emit(mark);if(ineligible)return;
          code[choice+(lazy?2:1)]=start
        }
        for(i=0;i<exits.length;i++)code[exits[i]+(lazy?1:2)]=code.length;
        return
      }
      // A single atom: the same kinds as the backtracker (char text is one unit here).
      if(k==='char'){if(!ignore&&node.value.length===1){emit(6);emit(charCodeAt(node.value,0))}else{emit(1);emit(datum(node.value))}return}
      if(k==='dot'){emit(2);emit(0);return}
      if(k==='class'){emit(3);emit(datum(node.value));return}
      if(k==='classEscape'){emit(4);emit(datum(node.value));return}
      if(k==='property'){emit(5);emit(datum({ranges:node.value,negated:node.negated}));return}
      ineligible=true
    }
    gen(compiled.tree);emit(0);
    if(ineligible){/*@@DIAGNOSTICS{*/diagnosticCounts.pikeIneligible++;/*}@@DIAGNOSTICS*/return null}
    /*@@DIAGNOSTICS{*/diagnosticCounts.pikeEligible++;/*}@@DIAGNOSTICS*/
    return {code:code,data:pdata,registers:registers}
  }
  // Runs the Pike program from start; returns the backtracker's result shape.
  function pikeSearch(compiled,pike,start,sticky){
    /*@@DIAGNOSTICS{*/diagnosticCounts.pikeEntries++;/*}@@DIAGNOSTICS*/
    var pcode=pike.code,count=pike.registers,size=pcode.length;
    var savedData=data;data=pike.data;
    // Thread lists: program counters and register arrays, in priority order.
    var cpc=[],cregs=[],npc=[],nregs=[],seen=new PositionArray(size),generation=0;
    var matched=null,matchEnd=-1;
    function assertion(op,pos){
      if(op===12)return pos===0||multiline&&terminator(input[pos-1]);
      if(op===13)return pos===length||multiline&&terminator(input[pos]);
      return (word(input[pos-1])!==word(input[pos]))===(op===14)
    }
    // Follows the instructions that consume nothing, depth first in
    // priority order, and lists the threads that wait on an atom or match.
    function add(pcs,regsList,pc,regs,pos){
      if(seen[pc]===generation)return;
      seen[pc]=generation;
      var op=pcode[pc];
      if(op===9){add(pcs,regsList,pcode[pc+1],regs,pos);return}
      if(op===8){add(pcs,regsList,pcode[pc+1],regs,pos);add(pcs,regsList,pcode[pc+2],regs,pos);return}
      if(op===10||op===24){/*@@DIAGNOSTICS{*/diagnosticCounts.pikeRegisterCopies++;diagnosticCounts.pikeRegisterSlots+=regs.length;/*}@@DIAGNOSTICS*/var saved=arraySlice.call(regs);saved[pcode[pc+1]]=pos;add(pcs,regsList,pc+2,saved,pos);return}
      if(op===11){/*@@DIAGNOSTICS{*/diagnosticCounts.pikeRegisterCopies++;diagnosticCounts.pikeRegisterSlots+=regs.length;/*}@@DIAGNOSTICS*/var ended=arraySlice.call(regs),group=pcode[pc+1];ended[group*2]=regs[pcode[pc+2]];ended[group*2+1]=pos;add(pcs,regsList,pc+3,ended,pos);return}
      if(op===23){/*@@DIAGNOSTICS{*/diagnosticCounts.pikeRegisterCopies++;diagnosticCounts.pikeRegisterSlots+=regs.length;/*}@@DIAGNOSTICS*/var cleared=arraySlice.call(regs);for(var g=pcode[pc+1];g<=pcode[pc+2];g++){cleared[g*2]=NONE;cleared[g*2+1]=NONE}add(pcs,regsList,pc+3,cleared,pos);return}
      if(op===25){if(regs[pcode[pc+1]]!==pos)add(pcs,regsList,pc+2,regs,pos);return}
      if(op>=12&&op<=15){if(assertion(op,pos))add(pcs,regsList,pc+1,regs,pos);return}
      append(pcs,pc);append(regsList,regs)
    }
    // Register 0 (unused by captures) holds where the thread's match began.
    function initial(at){var regs=[];for(var r=0;r<count;r++)append(regs,NONE);regs[0]=at;return regs}
    generation++;add(cpc,cregs,0,initial(start),start);
    for(var pos=start;;pos++){
      /*@@DIAGNOSTICS{*/diagnosticCounts.pikeActiveSamples++;diagnosticCounts.pikeActiveTotal+=cpc.length;if(cpc.length>diagnosticCounts.pikeActivePeak)diagnosticCounts.pikeActivePeak=cpc.length;/*}@@DIAGNOSTICS*/
      generation++;
      for(var t=0;t<cpc.length;t++){
        var pc=cpc[t],op=pcode[pc];
        if(op===0){matched=cregs[t];matchEnd=pos;break}
        if(pos<length&&atom(op,pcode[pc+1],pos,1)===pos+1)add(npc,nregs,pc+2,cregs[t],pos+1)
      }
      if(pos>=length)break;
      if(matched===null&&!sticky)add(npc,nregs,0,initial(pos+1),pos+1);
      // No thread left: done once a match exists (or the search is anchored);
      // otherwise the next position is still tried.
      if(npc.length===0&&(matched!==null||sticky))break;
      cpc=npc;cregs=nregs;npc=[];nregs=[]
    }
    data=savedData;
    if(matched===null)return null;
    /*@@DIAGNOSTICS{*/var copyFrame=diagnosticEnter('captureCopy');diagnosticCounts.captureCopies++;diagnosticCounts.captureBounds+=compiled.groups*2;/*}@@DIAGNOSTICS*/
    var captures=new PositionArray(compiled.groups*2+2);
    for(var c=2;c<captures.length;c++)captures[c]=matched[c];
    /*@@DIAGNOSTICS{*/diagnosticLeave(copyFrame);/*}@@DIAGNOSTICS*/
    return {end:matchEnd,captures:captures,start:matched[0]}
  }
  // Past the budget: use the Pike VM if the pattern allows it (compiled once).
  function switchToPike(){
    var program=current.program;
    if(program.pike===undefined)program.pike=pikeCompile(current);
    if(program.pike===null){backtracks=-Infinity;return false}
    /*@@DIAGNOSTICS{*/diagnosticCounts.pikeSwitches++;diagnosticCounts.switchBacktracks=backtracks;/*}@@DIAGNOSTICS*/
    return true
  }
  // Compute the exclusions for this input. Long strings keep the
  // original search without scanning ahead.
  function branchExclusions(probes,subject){
    var excluded=0;
    if(probes!==null&&subject.length<=128){
      for(var p=0;p<probes.length;p++){
        var pairs=probes[p],j=0;
        while(j<pairs.length){
          var at=intrinsic?intrinsic.safeCall(safeIndexOf,subject,pairs[j]):indexOf(subject,pairs[j]);
          if(at>=0)break;
          j++
        }
        if(j===pairs.length)excluded|=1<<p
      }
    }
    return excluded
  }
  // A warm global collector needs only the input to verify a key.
  // Return -1 for deferred setup, otherwise the VM register count.
  function prepare(compiled,subject,requireState){
    var program=compiled.program;
    if(program===undefined){program=assemble(compiled);compiled.program=program}
    input=subject;length=subject.length;
    if(collecting&&!requireState&&program.cache!==null)return -1;
    ignore=program.ignore;unicode=program.unicode;dotAll=program.dotAll;multiline=program.multiline;modeFrame=2;
    code=program.code;data=program.data;current=compiled;
    excludedBranches=program.probes===null?0:branchExclusions(program.probes,subject);
    if(program.choiceCalls<4&&++program.choiceCalls===4)program.choices=classAlternatives(compiled.tree);
    var stateSize=program.stateSize;
    if(stateSize>registerPool.length)registerPool=new PositionArray(stateSize*2);
    state=registerPool;undo=undoPool;frames=framePool;
    // What search reads of compiled, once per pattern (a global match loop
    // calls search for every match).
    if(compiled!==searched){
      // A class atom (opcode 3, datum, direction) followed by MATCH (0).
      // Leave the existing native scan in charge of small first-unit sets.
      searchAscii=!unicode&&!ignore&&!compiled.modifiers&&compiled.firstUnits===undefined&&
        code.length===4&&code[0]===3&&code[2]===1&&code[3]===0?data[code[1]].ascii:null;
      searched=compiled;searchPrefix=compiled.prefix;searchAnchored=compiled.anchored;
      searchScan=nativeScan===null?undefined:compiled.firstUnits;searchLiterals=compiled.literals;
      searchCount=searchLiterals===undefined?0:searchLiterals.length;searchUnits=compiled.literalUnits;
      searchLast=compiled.literalLast;searchWhole=compiled.whole;searchGroups=compiled.groups
    }
    return stateSize
  }
  var searched=null,searchAscii=null,searchPrefix=null,searchAnchored=false,searchScan,searchLiterals,searchCount=0,searchUnits,searchLast=0,searchWhole=false,searchGroups=0;
  function execute(compiled,subject,start,sticky){
    backtracks=0;
    // Never restart a whole-input scan at each sticky or global position.
    if(compiled.nonAsciiClass&&start===0&&!sticky&&nativeAscii(subject)===true)return null;
    if(usesDigitCapture(compiled)){
      var matched=digitCaptureSearch(compiled.digitCapture,subject,start,sticky);
      if(matched===null)return null;
      /*@@DIAGNOSTICS{*/var copyFrame=diagnosticEnter('captureCopy');diagnosticCounts.captureCopies++;diagnosticCounts.captureBounds+=2;/*}@@DIAGNOSTICS*/
      var captures=new PositionArray(4);captures[2]=matched.captureStart;captures[3]=matched.captureEnd;
      /*@@DIAGNOSTICS{*/diagnosticLeave(copyFrame);/*}@@DIAGNOSTICS*/
      return {start:matched.start,end:matched.end,captures:captures}
    }
    var stateSize=prepare(compiled,subject);
    var result=search(compiled,stateSize,start,sticky);
    input=undefined;current=null;
    return result
  }
  // A short global match can reuse offsets when every possible atom sees
  // the same answer at each position. Distinguish all code units except
  // whole ASCII ranges (digits, upper, lower) proved interchangeable.
  // Each range is uniform for dot, anchors, word boundaries and escapes.
  function matchSymbol(text,at){
    return intrinsic?intrinsic.safeCall(safeCharCodeAt,text,at):charCodeAt(text,at)
  }
  function matchAlphabet(compiled){
    var mask=7;
    function visit(node){
      var kind=node.kind;
      if(kind==='char'){
        if(node.value.length!==1){mask=0;return}
        var unit=matchSymbol(node.value,0);
        if(unit>=48&&unit<=57)mask&=~1;
        if(unit>=65&&unit<=90)mask&=~2;
        if(unit>=97&&unit<=122)mask&=~4
      }else if(kind==='class'){
        var bits=node.value.ascii;
        if(bits===null){mask=0;return}
        var digits=bits[1]&0x03ff0000,upper=bits[2]&0x07fffffe,lower=bits[3]&0x07fffffe;
        if(digits!==0&&digits!==0x03ff0000)mask&=~1;
        if(upper!==0&&upper!==0x07fffffe)mask&=~2;
        if(lower!==0&&lower!==0x07fffffe)mask&=~4
      }else if(kind==='group'||kind==='look'||kind==='repeat')visit(node.value);
      else if(kind==='sequence'||kind==='alternative'){
        for(var i=0;i<node.value.length&&mask;i++){
          if(node===compiled.tree&&i<8&&(compiled.program.guardedArms&(1<<i)))continue;
          visit(node.value[i])
        }
      }else if(kind!=='anchor'&&kind!=='boundary'&&kind!=='dot'&&kind!=='classEscape')mask=0
    }
    visit(compiled.tree);
    return mask
  }
  function matchCache(compiled,start,sticky){
    var program=compiled.program;
    if(program.choices!==null||start!==0||sticky||unicode||ignore||compiled.modifiers||compiled.groups!==0||
       length<4||length>32||compiled.tree.kind!=='alternative'||program.code.length<64)return null;
    // The alphabet omits guarded arms only for calls where all are excluded.
    if(program.probes!==null&&excludedBranches!==((1<<program.probes.length)-1))return null;
    if(program.warm<4&&++program.warm===4){
      var mask=matchAlphabet(compiled);
      // 32 scratch bytes, then 16 slots: length, count, 32 symbols and
      // up to 33 pairs (a final empty match may occur at the end).
      if(mask)program.cache={mask:mask,bytes:new ByteArray(32+16*100)}
    }
    return program.cache
  }
  function projectUnit(unit,mask){
    if((mask&1)&&unit>=48&&unit<=57)return 128;
    if((mask&2)&&unit>=65&&unit<=90)return 129;
    if((mask&4)&&unit>=97&&unit<=122)return 130;
    return unit
  }
  // All guarded pairs were absent when these offsets were produced.
  // An unchanged pair stays absent under projection. For a changed pair
  // the original can occur only where its projected symbols are adjacent.
  function needsGuardCheck(probes,cache){
    var bytes=cache.bytes,mask=cache.mask;
    for(var p=0;p<probes.length;p++){
      var pairs=probes[p];
      for(var j=0;j<pairs.length;j++){
        var pair=pairs[j];
        if(pair.length!==2)return true;
        var a=matchSymbol(pair,0),b=matchSymbol(pair,1);
        if(a>=128||b>=128)continue;
        var first=projectUnit(a,mask),second=projectUnit(b,mask);
        if(first===a&&second===b)continue;
        for(var k=1;k<length;k++)if(bytes[k-1]===first&&bytes[k]===second)return true
      }
    }
    return false
  }
  function matchSlot(cache){
    if(nativeMatchSlot!==null)return nativeMatchSlot(input,cache.mask,cache.bytes);
    var bytes=cache.bytes,mask=cache.mask,hash=0;
    for(var i=0;i<length;i++){
      var unit=matchSymbol(input,i);
      if(unit>=128)return -1;
      unit=projectUnit(unit,mask);
      bytes[i]=unit;hash=(hash*31+unit)&15
    }
    return 32+hash*100
  }
  function reuseOffsets(cache,slot,result,probes){
    var bytes=cache.bytes;
    // The native probe has compared the entire projected key on a hit.
    if(slot<0)slot=-slot;
    else{
      if(nativeMatchSlot!==null||bytes[slot]!==length)return false;
      for(var i=0;i<length;i++)if(bytes[i]!==bytes[slot+2+i])return false
    }
    var count=bytes[slot+1];
    // At most 33 matches. Defer the projection proof until the key
    // repeats, so evicted one-off keys never pay for it. Bit 6 means
    // untested and bit 7 requires a literal check on every reuse.
    if(count>=64){
      if(count&64){
        count&=63;
        if(needsGuardCheck(probes,cache))count|=128;
        bytes[slot+1]=count
      }
      if(count&128){
        if(branchExclusions(probes,input)!==((1<<probes.length)-1))return false;
        count&=63
      }
    }
    /*@@DIAGNOSTICS{*/var resultFrame=diagnosticEnter('resultMaterialization');try{/*}@@DIAGNOSTICS*/
    for(var j=0;j<count;j++){
      var offset=slot+34+j*2;
      nativeAppend(result,slice(input,bytes[offset],bytes[offset+1]))
    }
    /*@@DIAGNOSTICS{*/}finally{diagnosticLeave(resultFrame)}/*}@@DIAGNOSTICS*/
    return true
  }
  // The global match loop of String.prototype.match (#389):
  // RegExpBuiltinExec repeated from the end of each match (one code unit,
  // or one code point in unicode mode, past an empty one) until it fails,
  // as RegExp.prototype[Symbol.match] does with the builtin exec. Returns
  // the matched strings or null, and leaves lastIndex 0 as the failing exec
  // does. undefined when the expression's own flags differ from the ones
  // [Symbol.match] read (an overridden flags getter) or have d: the
  // caller then runs the generic loop.
  function matchStrings(re,subject,start,sticky,pattern,flags,unicodeMode,verified){
    /*@@DIAGNOSTICS{*/if(verified&&recentGlobal!==null)diagnosticCounts.verifiedGlobalBypasses++;/*}@@DIAGNOSTICS*/
    var compiled=verified&&recentGlobal!==null?recentGlobal:compile(pattern,flags);
    // The intrinsic flags belong to the compiled pattern. The mode read
    // through the public flags getter must still agree on every call.
    if(compiled.matchUnicode===null||compiled.matchUnicode!==unicodeMode)return undefined;
    if(!verified&&intrinsic&&intrinsic.collectable&&flags==='g'){
      intrinsic.collectPattern=pattern;recentGlobal=compiled
    }
    if(compiled.nonAsciiClass&&start===0&&!sticky&&nativeAscii(subject)===true){
      re.lastIndex=0;
      return null
    }
    // Matches are consumed at once: search reuses one record for them.
    collecting=true;
    try{
      var stateSize=prepare(compiled,subject),result=[],at=start;
      var program=compiled.program,cache;
      // A populated cache certifies the immutable pattern checks only.
      // Recheck the call-specific conditions even on a warm program.
      if(stateSize<0)cache=start===0&&!sticky&&length>=4&&length<=32?program.cache:null;
      else cache=matchCache(compiled,start,sticky);
      var slot=cache===null?-1:matchSlot(cache);
      if(slot===-1||!reuseOffsets(cache,slot,result,program.probes)){
        if(stateSize<0){
          stateSize=prepare(compiled,subject,true);
          if(program.probes!==null&&excludedBranches!==((1<<program.probes.length)-1))slot=-1
        }
        if(searchWhole)literalReset();
        if(slot>=0)cache.bytes[slot]=0;
        while(true){
          backtracks=0;
          var matched=search(compiled,stateSize,at,sticky);
          if(matched===null)break;
          var begin=matched.start,end=matched.end;
          if(slot>=0){
            var offset=slot+34+result.length*2;
            cache.bytes[offset]=begin;cache.bytes[offset+1]=end
          }
          /*@@DIAGNOSTICS{*/var resultFrame=diagnosticEnter('resultMaterialization');try{/*}@@DIAGNOSTICS*/
          append(result,slice(subject,begin,end));
          /*@@DIAGNOSTICS{*/}finally{diagnosticLeave(resultFrame)}/*}@@DIAGNOSTICS*/
          at=end;
          if(end===begin){
            if(unicodeMode&&end+1<length){
              var first=charCodeAt(subject,end),second=charCodeAt(subject,end+1);
              at=end+(first>=0xd800&&first<=0xdbff&&second>=0xdc00&&second<=0xdfff?2:1)
            }else at=end+1
          }
        }
        if(slot>=0){
          for(var i=0;i<length;i++)cache.bytes[slot+2+i]=cache.bytes[i];
          cache.bytes[slot+1]=result.length|(program.probes===null?0:64);
          cache.bytes[slot]=length
        }
      }
    }finally{collecting=false;input=undefined;current=null}
    re.lastIndex=0;
    return result.length===0?null:result
  }
  // The captures of a match of a pattern without groups: only read.
  var noCaptures=new PositionArray(2);
  // The match record of search while matchStrings runs.
  var collecting=false,collected={end:0,captures:noCaptures,start:0};
  function matchRecord(start,end,captures){
    if(!collecting)return {end:end,captures:captures,start:start};
    collected.start=start;collected.end=end;collected.captures=captures;
    return collected
  }
  // A pattern of literal strings only (compiled.whole) in matchStrings: the
  // leftmost match is the nearest occurrence of any of them, the first in
  // priority order where several start at one position. indexOf finds each
  // string's next occurrence natively, and it is kept for the later
  // searches of the loop, so that each string's occurrences are scanned
  // once. (A single exec keeps the candidate loop: without the loop's
  // cache, a rare string would be scanned to the end at every call.)
  var literalAt=[],literalFrom=[];
  function literalReset(){for(var l=0;l<searchCount;l++){literalAt[l]=-1;literalFrom[l]=length+1}}
  function literalSearch(start){
    var best=-1,which=0;
    for(var l=0;l<searchCount;l++){
      var at=literalAt[l];
      if(literalFrom[l]>start||(at>=0&&at<start)){
        at=start>length?-1:safeIndexOf.call(input,searchLiterals[l],start);
        literalAt[l]=at;literalFrom[l]=start
      }
      if(at>=0&&(best<0||at<best)){best=at;which=l}
    }
    if(best<0)return null;
    return matchRecord(best,best+searchLiterals[which].length,noCaptures)
  }
  function search(compiled,stateSize,start,sticky){
    /*@@DIAGNOSTICS{*/
    if(diagnosticMode==='digits')return diagnosticDigitSearch(compiled,start,sticky);
    /*}@@DIAGNOSTICS*/
    if(unicode&&start>0&&start<length){
      var low=charCodeAt(input,start),high=charCodeAt(input,start-1);
      if(low>=0xdc00&&low<=0xdfff&&high>=0xd800&&high<=0xdbff)start--
    }
    // Preserve leftmost-first choice even when an earlier arm is longer.
    // Non-ASCII lookahead resumes the VM at the same candidate.
    var choices=compiled.program.choices;
    if(choices!==null){
      if(nativeChoice!==null&&start===0&&!sticky&&length<=128){
        var picked=nativeChoice(input,choices.table);
        if(picked===-1)return null;
        if(picked>=0&&(picked&255)!==0){
          var hitAt=picked>>>8,mask=picked&255,which=0;
          while(!(mask&1)){mask>>>=1;which++}
          return matchRecord(hitAt,hitAt+choices.widths[which],noCaptures)
        }
      }
      var stop=sticky&&start<length?start+1:length;
      while(start<stop){
        var possible=255,col=0;
        while(col<choices.width&&possible){
          var at=start+col,unit=at<length?matchSymbol(input,at):128;
          if(at<length&&unit>=128)break;
          possible&=choices.table[col*129+unit];col++
        }
        if(possible){
          if(col<choices.width)break;
          var arm=0;
          while(!(possible&1)){possible>>>=1;arm++}
          return matchRecord(start,start+choices.widths[arm],noCaptures)
        }
        start++
      }
      if(start>=stop)return null
    }
    // An entire one-class pattern has no captures, assertions or empty
    // matches. Scan only the ASCII prefix and resume the ordinary search
    // at the first other unit. Sticky execution may inspect just one unit.
    if(searchAscii!==null){
      var limit=sticky&&start<length?start+1:length;
      while(start<limit){
        var c=charCodeAt(input,start);
        if(c>=128)break;
        if(searchAscii[c>>>5]&(1<<(c&31)))return matchRecord(start,start+1,noCaptures);
        start++
      }
      if(start>=limit)return null
    }
    var prefix=sticky?null:searchPrefix;
    var anchored=searchAnchored;
    var scan=sticky?undefined:searchScan;
    /*@@DIAGNOSTICS{*/
    if(!sticky&&diagnosticMode==='first-unit'&&compiled.prefix){prefix=null;scan=compiled.prefix[0]}
    /*}@@DIAGNOSTICS*/
    var literals=searchLiterals,count=searchCount;
    var literalUnits=searchUnits,literalLast=searchLast;
    if(searchWhole&&collecting&&!sticky)return literalSearch(start);
    // A failed run undoes its register changes: the registers are cleared
    // once, not before every candidate.
    for(var s=0;s<stateSize;s++)state[s]=NONE;
    undoTop=0;frameTop=0;
    for(var candidate=start;candidate<=length;candidate++){
      if(anchored&&candidate>0)return null;
      if(prefix!==null){
        /*@@DIAGNOSTICS{*/var prefixFrame=diagnosticEnter('prefixSearch');diagnosticCounts.prefixSearches++;/*}@@DIAGNOSTICS*/
        var found=safeIndexOf.call(input,prefix,candidate);
        /*@@DIAGNOSTICS{*/diagnosticLeave(prefixFrame);/*}@@DIAGNOSTICS*/
        if(found<0)return null;
        candidate=found
      }else if(scan!==undefined){
        /*@@DIAGNOSTICS{*/var scanFrame=diagnosticEnter('firstUnitSearch');diagnosticCounts.firstUnitSearches++;/*}@@DIAGNOSTICS*/
        var next;
        /*@@DIAGNOSTICS{*/if(diagnosticMode==='first-unit')next=diagnosticFirstUnit(input,candidate,scan);else/*}@@DIAGNOSTICS*/
        next=nativeScan(input,candidate,scan);
        /*@@DIAGNOSTICS{*/diagnosticLeave(scanFrame);/*}@@DIAGNOSTICS*/
        if(next===-1)return null;
        if(typeof next==='number')candidate=next
      }
      /*@@DIAGNOSTICS{*/diagnosticCounts.candidatePositions++;/*}@@DIAGNOSTICS*/
      if(count>0){
        var hit=0;
        if(literalUnits!==undefined){
          if(candidate+literalLast>=length){if(sticky)break;return null}
          var second=charCodeAt(input,candidate+1),last=charCodeAt(input,candidate+literalLast);
          while(hit<count&&(literalUnits[hit*2]!==second||literalUnits[hit*2+1]!==last||!safeStartsWith.call(input,literals[hit],candidate)))hit++
        }else while(hit<count&&!safeStartsWith.call(input,literals[hit],candidate))hit++;
        if(hit===count){if(sticky)break;continue}
        if(searchWhole)return matchRecord(candidate,candidate+literals[hit].length,noCaptures)
      }
      var end=run(0,candidate);
      if(end===-2)return pikeSearch(compiled,compiled.program.pike,candidate,sticky||anchored);
      if(end>=0){
        // Capture bounds as registers: 4294967295 marks a group that did not
        // participate (slots 0 and 1 are unused).
        var captures=noCaptures;
        if(searchGroups>0){
          /*@@DIAGNOSTICS{*/var copyFrame=diagnosticEnter('captureCopy');diagnosticCounts.captureCopies++;diagnosticCounts.captureBounds+=searchGroups*2;/*}@@DIAGNOSTICS*/
          captures=new PositionArray(searchGroups*2+2);
          for(var c=2;c<captures.length;c++)captures[c]=state[c]
          /*@@DIAGNOSTICS{*/;diagnosticLeave(copyFrame);/*}@@DIAGNOSTICS*/
        }
        return matchRecord(candidate,end,captures)
      }
      if(sticky)break;
      if(unicode&&candidate+1<length){
        var leading=charCodeAt(input,candidate),trailing=charCodeAt(input,candidate+1);
        if(leading>=0xd800&&leading<=0xdbff&&trailing>=0xdc00&&trailing<=0xdfff)candidate++
      }
    }
    return null
  }
  // The indices property of a match result for the d flag
  // (MakeMatchIndicesIndexPairArray): [start, end] per capture or undefined,
  // and a groups object (or undefined).
  function indices(result,compiled,matched){
    if(!compiled.hasIndices)return;
    /*@@DIAGNOSTICS{*/diagnosticCounts.indexPairs++;for(var pair=1;pair<=compiled.groups;pair++)if(matched.captures===undefined||matched.captures[pair*2]!==NONE)diagnosticCounts.indexPairs++;for(var namedPair=0;namedPair<compiled.names.length;namedPair++)if(matched.captures===undefined||matched.captures[compiled.names[namedPair].index*2]!==NONE)diagnosticCounts.indexPairs++;/*}@@DIAGNOSTICS*/
    var captures=matched.captures,pairs=[],groups=undefined;
    append(pairs,[matched.start,matched.end]);
    if(captures===undefined)append(pairs,[matched.captureStart,matched.captureEnd]);
    else for(var i=1;i<=compiled.groups;i++)append(pairs,captures[i*2]===4294967295?undefined:[captures[i*2],captures[i*2+1]]);
    if(compiled.names.length){
      groups=Object.create(null);
      for(var i=0;i<compiled.names.length;i++){
        var at=compiled.names[i].index*2;
        // A repeated name keeps the pair of the group that participated.
        if(captures===undefined)groups[compiled.names[i].name]=[matched.captureStart,matched.captureEnd];
        else if(captures[at]!==4294967295)groups[compiled.names[i].name]=[captures[at],captures[at+1]];
        else if(!(compiled.names[i].name in groups))groups[compiled.names[i].name]=undefined
      }
    }
    appendDescriptor.value=groups;Object.defineProperty(pairs,'groups',appendDescriptor);
    appendDescriptor.value=pairs;Object.defineProperty(result,'indices',appendDescriptor);
    appendDescriptor.value=undefined
  }
  // RegExpBuiltinExec after the native part (__nonaRegexpVm): the match at
  // or after start, lastIndex, and the result array, or null.
  function exec(re,subject,start,sticky,pattern,flags,testOnly){
    var compiled=compile(pattern,flags);
    var fast=usesDigitCapture(compiled);
    if(fast&&nativeDigitExec!==null&&!compiled.hasIndices&&compiled.names.length===0){
      var digitShape=compiled.digitCapture;
      /*@@DIAGNOSTICS{*/var nativeFrame=diagnosticEnter('nativeDigitExec');try{/*}@@DIAGNOSTICS*/
      var nativeResult=nativeDigitExec(subject,start,sticky,digitShape.prefix,digitShape.suffix,re,compiled.updatesLastIndex,testOnly);
      /*@@DIAGNOSTICS{*/}finally{diagnosticLeave(nativeFrame)}/*}@@DIAGNOSTICS*/
      if(nativeResult!==undefined)return nativeResult
    }
    var matched=fast?digitCaptureSearch(compiled.digitCapture,subject,start,sticky):execute(compiled,subject,start,sticky);
    if(matched===null){
      if(compiled.updatesLastIndex)re.lastIndex=0;
      return null
    }
    if(compiled.updatesLastIndex)re.lastIndex=matched.end;
    // Only an internal builtin test can request the receiver as a private
    // success marker. The caller converts it to true before returning.
    if(testOnly)return re;
    /*@@DIAGNOSTICS{*/diagnosticCounts.publicResults++;var resultFrame=diagnosticEnter('resultMaterialization');try{/*}@@DIAGNOSTICS*/
    var result=[slice(subject,matched.start,matched.end)],captures=matched.captures;
    // The captures go at the end of the fresh array: CreateDataProperty
    // natively, without a descriptor per element.
    if(fast){
      /*@@DIAGNOSTICS{*/diagnosticCounts.captureBuffersSaved++;/*}@@DIAGNOSTICS*/
      append(result,slice(subject,matched.captureStart,matched.captureEnd))
    }else for(var i=1;i<=compiled.groups;i++){
      var begin=captures[i*2];
      append(result,begin===NONE?undefined:slice(subject,begin,captures[i*2+1]))
    }
    var groups=undefined;
    if(compiled.names.length){
      groups=objectCreate(null);
      for(var i=0;i<compiled.names.length;i++){
        // A duplicate name (ES2025) keeps the value of the group that participated.
        var named=compiled.names[i],first=fast?matched.captureStart:captures[named.index*2];
        if(first!==NONE)groups[named.name]=slice(subject,first,fast?matched.captureEnd:captures[named.index*2+1]);
        else if(!(named.name in groups))groups[named.name]=undefined
      }
    }
    if(plainResultKeys()){result.index=matched.start;result.input=subject;result.groups=groups}
    else{
      dataField.value=matched.start;defineProperty(result,'index',dataField);
      dataField.value=subject;defineProperty(result,'input',dataField);
      dataField.value=groups;defineProperty(result,'groups',dataField);
      dataField.value=undefined
    }
    // The d flag: the core adds indices, so programs without the engine do not carry the code.
    indices(result,compiled,matched);
    return result
    /*@@DIAGNOSTICS{*/}finally{diagnosticLeave(resultFrame)}/*}@@DIAGNOSTICS*/
  }
  /*@@DIAGNOSTICS{*/
  // A deliberately narrow benchmark experiment, never linked into production.
  // Mandatory literal prefix + one captured greedy ASCII digit run + literal
  // suffix beginning with a non-digit. No flags that alter character matching.
  function diagnosticDigits(compiled){
    return compiled.digitCapture
  }
  function diagnosticDigitSearch(compiled,start,sticky){
    var shape=compiled.diagnosticDigitShape;
    if(shape===undefined){shape=diagnosticDigits(compiled);compiled.diagnosticDigitShape=shape}
    if(shape===null)throw new Error('Ineligible diagnostic digit pattern');
    for(var at=start;at<=length;at++){
      var frame=diagnosticEnter('prefixSearch');diagnosticCounts.prefixSearches++;
      var begin=sticky?(safeStartsWith.call(input,shape.prefix,at)?at:-1):safeIndexOf.call(input,shape.prefix,at);
      diagnosticLeave(frame);if(begin<0)return null;at=begin;diagnosticCounts.candidatePositions++;
      frame=diagnosticEnter('digitRun');
      var from=at+shape.prefix.length,end=from;
      while(end<length){var unit=charCodeAt(input,end);if(unit<48||unit>57)break;end++}
      var hit=end>from&&safeStartsWith.call(input,shape.suffix,end);diagnosticLeave(frame);
      if(hit){
        frame=diagnosticEnter('captureCopy');diagnosticCounts.captureCopies++;diagnosticCounts.captureBounds+=2;
        var captures=new PositionArray(4);captures[2]=from;captures[3]=end;diagnosticLeave(frame);
        return matchRecord(at,end+shape.suffix.length,captures)
      }
      if(sticky)return null;
      at=end-shape.prefix.length
    }
    return null
  }
  function diagnosticForcePike(compiled,subject,start,sticky){
    prepare(compiled,subject);
    try{
      var pike=pikeCompile(compiled);
      if(pike===null)throw new Error('Ineligible forced Pike pattern');
      return pikeSearch(compiled,pike,start,sticky)
    }finally{input=undefined;current=null}
  }
  compile=diagnosticWrap(compile,'compile');compileUncached=diagnosticWrap(compileUncached,'compileUncached');
  prepare=diagnosticWrap(prepare,'prepare');assemble=diagnosticWrap(assemble,'assemble');
  execute=diagnosticWrap(execute,'execute');matchStrings=diagnosticWrap(matchStrings,'matchStrings');
  search=diagnosticWrap(search,'search');run=diagnosticWrap(run,'run');
  digitCaptureSearch=diagnosticWrap(digitCaptureSearch,'search');
  exec=diagnosticWrap(exec,'exec');indices=diagnosticWrap(indices,'indices');
  // Time substrings in parsing/assembly within those phases. Substring counts
  // continue to cover every phase.
  var diagnosticSlice=slice;
  slice=function(string,start,end){
    var parent=diagnosticStack[diagnosticStack.length-1];
    if(parent&&(parent.name==='compileUncached'||parent.name==='assemble'||parent.name==='pikeCompile'))return diagnosticSlice(string,start,end);
    var frame=diagnosticEnter('substring');try{return diagnosticSlice(string,start,end)}finally{diagnosticLeave(frame)}
  };
  pikeCompile=diagnosticWrap(pikeCompile,'pikeCompile');pikeSearch=diagnosticWrap(pikeSearch,'pikeSearch');
  /*}@@DIAGNOSTICS*/
  // setBacktrackBudget is for tests: 0 switches to the Pike VM at the first backtrack.
  return {compile:compile,execute:execute,exec:exec,matchStrings:matchStrings,indices:indices,setBacktrackBudget:function(steps){backtrackBudget=steps}
    /*@@MEMORY{*/,finishCacheProbe:function(release,detachSearch){
      var count=cacheEntries;
      if(release){
        compileCache=null;cacheEntries=0;
        /*@@PROTECT{*/survivors=null;survivorCount=0;/*}@@PROTECT*/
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
    }/*}@@MEMORY*/
    /*@@DIAGNOSTICS{*/,diagnostics:{reset:diagnosticReset,snapshot:diagnosticSnapshot,setSearchMode:function(mode){if(mode!=='production'&&mode!=='first-unit'&&mode!=='digits')throw new Error('Unknown diagnostic mode');diagnosticMode=mode},digitEligible:function(compiled){return diagnosticDigits(compiled)!==null},pikeEligible:function(compiled){return pikeCompile(compiled)!==null},forcePike:diagnosticForcePike,nativeFirstUnit:nativeScan!==null,nativeAppend:intrinsic!==null||typeof globalThis.regexpCaptureAppend==='function'}/*}@@DIAGNOSTICS*/
  }
})()
