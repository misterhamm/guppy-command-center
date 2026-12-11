// Self-hosted audio worklet: microphone PCM stays local until a completed turn.
class GuppyVoicePCM extends AudioWorkletProcessor {
 constructor(){super();this.block=new Float32Array(1024);this.offset=0;}
 process(inputs,outputs){
  for(const output of outputs)for(const channel of output)channel.fill(0);
  const input=inputs[0]?.[0];if(!input)return true;
  let cursor=0;
  while(cursor<input.length){const size=Math.min(this.block.length-this.offset,input.length-cursor);this.block.set(input.subarray(cursor,cursor+size),this.offset);this.offset+=size;cursor+=size;
   if(this.offset===this.block.length){this.port.postMessage(this.block,[this.block.buffer]);this.block=new Float32Array(1024);this.offset=0;}
  }
  return true;
 }
}
registerProcessor('guppy-voice-pcm',GuppyVoicePCM);
