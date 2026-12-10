export function calendarAddDays(iso,n){const date=new Date(iso+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+n);return date.toISOString().slice(0,10);}
export function calendarMonday(iso){const dow=new Date(iso+'T12:00:00Z').getUTCDay();return calendarAddDays(iso,dow===0?-6:1-dow);}
export function calendarIntervalLabel(startAt,endAt,timeZone){
 if(!startAt||!endAt)return '';
 try{const formatter=new Intl.DateTimeFormat('en-US',{timeZone,month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});return formatter.format(new Date(startAt))+' – '+formatter.format(new Date(endAt));}catch{return '';}
}
export function calendarClockLabel(minutes){if(minutes===1440)return 'midnight';const h=Math.floor(minutes/60),m=minutes%60;return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`;}
export function calendarDateLabel(iso){return new Date(iso+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});}
export function calendarRangeLabel(start,end){return start===end?calendarDateLabel(start):calendarDateLabel(start)+' – '+calendarDateLabel(end);}
