// A chat-completion event is only a wake-up hint. The owned receipt remains authoritative.
export function watchVoiceReply({read,onResult,onError,onPending=()=>{},signal,now=()=>performance.now(),schedule=setTimeout,unschedule=clearTimeout}){
 let stopped=false,inFlight=false,again=false,timer;const began=now();
 function cancel(){stopped=true;unschedule(timer);signal?.removeEventListener('abort',cancel);}
 function wake(){
  if(stopped)return;unschedule(timer);
  if(inFlight){again=true;return;}inFlight=true;
  Promise.resolve().then(read).then(result=>{
   inFlight=false;if(stopped)return;
   if(result.status!=='pending'){cancel();onResult(result);return;}
   if(now()-began>=600000){cancel();onError(new Error('This request is taking longer. Follow its progress in the chat.'));return;}
   onPending();if(again){again=false;wake();}else timer=schedule(wake,now()-began>30000?5000:1000);
  }).catch(error=>{inFlight=false;if(!stopped){cancel();onError(error);}});
 }
 signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();else wake();
 return{wake,cancel};
}
