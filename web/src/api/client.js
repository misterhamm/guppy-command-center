// Thin API client. The backend proxies Notion / Google Calendar / Guppy
// server-side — credentials never reach the browser.

let sessionRevision = 0;
export const advanceSessionRevision = () => ++sessionRevision;

async function req(method, path, body, keepalive = false, signal) {
  const revision = sessionRevision;
  const res = await fetch('/api' + path, {
    method, keepalive, signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/') && revision === sessionRevision) {
      window.dispatchEvent(new Event('cc-session-expired'));
    }
    let msg = 'HTTP ' + res.status;
    try { msg = (await res.json()).error || msg; } catch (e) { /* keep status */ }
    const error = new Error(msg);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

export const api = {
  getSession: () => req('GET', '/auth/session'),
  login: (credentials) => req('POST', '/auth/login', credentials),
  logout: () => req('POST', '/auth/logout'),
  changePassword: (passwords) => req('POST', '/auth/password', passwords),
  getTasks: () => req('GET', '/tasks'),
  getEmailReview: () => req('GET', '/email-review'),
  completeEmailItem: id => req('POST', '/email-review/complete', { id }),
  getEmailArchiveActions: () => req('GET', '/email-review/archive-actions'),
  archiveEmailItem: id => req('POST', '/email-review/archive', { id }),
  retryEmailArchive: id => req('POST', '/email-review/archive/' + encodeURIComponent(id) + '/retry', {}),
  undoEmailArchive: id => req('POST', '/email-review/archive/' + encodeURIComponent(id) + '/undo', {}),
  createTask: (task) => req('POST', '/tasks', task),
  patchTask: (id, patch) => req('PATCH', '/tasks/' + encodeURIComponent(id), patch),
  deleteTask: (id) => req('DELETE', '/tasks/' + encodeURIComponent(id)),
  restoreTask: (id) => req('POST', '/tasks/' + encodeURIComponent(id) + '/restore'),
  getAliases: () => req('GET', '/aliases'),
  getProjects: () => req('GET', '/projects'),
  patchProject: (id, patch) => req('PATCH', '/projects/' + encodeURIComponent(id), patch),
  getCalendar: weekStart => req('GET', '/calendar'+(weekStart?'?weekStart='+encodeURIComponent(weekStart):'')),
  getLogos: () => req('GET', '/logos'),
  uploadLogo: (projectId, dataUrl) => req('POST', '/logos', { projectId, dataUrl }),
  guppyWorkspace: deviceId => req('GET', '/guppy/workspace?deviceId=' + encodeURIComponent(deviceId)),
  saveGuppyWorkspace: body => req('PUT', '/guppy/workspace', body, true),
  uploadGuppyImage: body => req('POST','/guppy/images',body),
  guppyVoiceTranscribe: (dataUrl,signal) => req('POST','/guppy/voice/transcribe',{dataUrl},false,signal),
  guppyVoiceSend: body => req('POST','/guppy/voice/send',body),
  guppyVoiceReply: (id,signal) => req('GET','/guppy/voice/reply?admissionId='+encodeURIComponent(id),undefined,false,signal),
  guppyVoiceSpeak: (admissionId,signal) => req('POST','/guppy/voice/speak',{admissionId},false,signal),
  guppyVoiceCheck: (dataUrl,signal) => req('POST','/guppy/voice-test',{dataUrl},false,signal),
  guppyHistory: () => req('GET', '/guppy/chat'),
  guppySend: body => req('POST', '/guppy/chat', body),
  guppyStop: () => req('POST', '/guppy/stop', {}),
  guppyRespond: body => req('POST', '/guppy/respond', body)
};
