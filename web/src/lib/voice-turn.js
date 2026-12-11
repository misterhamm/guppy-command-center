// Local energy-based turn detection, not speaker recognition or semantic noise classification.
export function voiceWav(samples,sourceRate) {
 if(!Number.isFinite(sourceRate)||sourceRate<8000||sourceRate>192000)throw Error('Unsupported microphone sample rate.');
 const rate=16000,count=Math.min(rate*12,Math.floor(samples.length*rate/sourceRate)),buffer=new ArrayBuffer(44+count*2),view=new DataView(buffer);
 const text=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
 text(0,'RIFF');view.setUint32(4,buffer.byteLength-8,true);text(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,count*2,true);
 for(let i=0;i<count;i++){const position=i*sourceRate/rate,left=Math.floor(position),fraction=position-left;const value=Math.max(-1,Math.min(1,(samples[left]||0)*(1-fraction)+(samples[Math.min(left+1,samples.length-1)]||0)*fraction));view.setInt16(44+i*2,value<0?value*32768:value*32767,true);}
 return buffer;
}
export class VoiceTurnDetector {
 constructor({sampleRate=16000,pauseMs=1400,maxMs=12000,idleMs=60000}={}) {
  this.rate=sampleRate;this.pause=pauseMs;this.maxSamples=Math.floor(sampleRate*maxMs/1000);this.idleLimit=idleMs;
  this.pre=[];this.preLength=0;this.parts=[];this.length=0;this.noise=.002;this.quiet=0;this.voiced=0;this.run=0;this.longest=0;this.idle=0;this.talking=false;this.done=false;
 }
 push(input) {
  if(this.done||!input.length)return null;
  const samples=new Float32Array(input),ms=samples.length*1000/this.rate;this.idle+=ms;
  let energy=0;for(const value of samples)energy+=value*value;
  const rms=Math.sqrt(energy/samples.length),loud=rms>=Math.max(.018,this.noise*3.5);
  if(!loud&&!this.parts.length)this.noise=Math.min(.008,this.noise*.98+rms*.02);
  if(!this.parts.length&&!loud){
   this.pre.push(samples);this.preLength+=samples.length;
   while(this.pre.length>1&&this.preLength-this.pre[0].length>=this.rate*.3)this.preLength-=this.pre.shift().length;
   if(this.idle>=this.idleLimit){this.done=true;return{reason:'idle',autoSend:false,samples:null};}
   return null;
  }
  if(!this.parts.length){this.parts=this.pre;this.length=this.preLength;this.pre=[];this.preLength=0;}
  this.parts.push(samples);this.length+=samples.length;
  if(loud){this.quiet=0;this.voiced+=ms;this.run+=ms;this.longest=Math.max(this.longest,this.run);this.talking=true;}
  else {this.quiet+=ms;this.run=0;this.talking=false;}
  const qualified=this.voiced>=500&&this.longest>=200;
  if(qualified)this.idle=0;
  if(this.idle>=this.idleLimit&&!qualified&&!loud){this.done=true;return{reason:'idle',autoSend:false,samples:null};}
  if(this.quiet>=this.pause){
   if(qualified)return this.finish('silence');
   this.parts=[];this.length=0;this.quiet=0;this.voiced=0;this.longest=0;return null;
  }
  if(this.length>=this.maxSamples)return this.finish('limit');
  return null;
 }
 finish(reason='manual') {
  if(this.done)return null;this.done=true;
  if(!this.length)return{reason,autoSend:false,samples:null};
  const trim=reason==='silence'?Math.floor(Math.max(0,this.quiet-200)*this.rate/1000):0;
  const count=Math.min(this.maxSamples,Math.max(0,this.length-trim)),samples=new Float32Array(count);let offset=0;
  for(const part of this.parts){if(offset>=count)break;const size=Math.min(part.length,count-offset);samples.set(part.subarray(0,size),offset);offset+=size;}
  this.parts=[];this.pre=[];return{reason,autoSend:reason==='silence',samples,sampleRate:this.rate};
 }
}
