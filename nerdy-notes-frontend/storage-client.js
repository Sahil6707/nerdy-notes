// Staging serves /api from the same origin (or configure its dedicated host here).
// Never send staging credentials or test uploads to production.
const notesApi = ['nerdynotes.in','www.nerdynotes.in'].includes(location.hostname)
  ? 'https://nerdy-notes-backend.onrender.com/api' : location.origin + '/api';

const directorySubject = document.currentScript?.dataset.directory;
const directoryResponse = directorySubject
  ? fetch(notesApi+'/notes?subject='+encodeURIComponent(directorySubject)).catch(()=>null)
  : null;

const trustedPDFHost = ['nerdynotes.in','www.nerdynotes.in'].includes(location.hostname)
  ? 'nerdynotes-storage.sahilkoslia2220.workers.dev'
  : 'nerdynotes-storage-staging.sahilkoslia2220.workers.dev';

if (directorySubject || location.pathname.endsWith('/preview.html')) {
  const warm = document.createElement('link');
  warm.rel = 'preconnect';
  warm.href = 'https://' + trustedPDFHost;
  document.head.append(warm);
}

async function pdfLink(id, download = false, guest = false) {
  const token = !guest && localStorage.getItem('token');
  const endpoint = download ? 'download' : 'preview';
  const response = await fetch(notesApi + '/notes/' + endpoint + '/' + encodeURIComponent(id) + '?link=1', {
    headers:token ? {Authorization:'Bearer ' + token} : {}, cache:'no-store'
  });
  if (!response.ok) {
    if ([429,503,507].includes(response.status)) throw new Error('Storage is busy or at its limit. Please retry later.');
    if (response.status === 401 && token) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (!download) return pdfLink(id,false,true);
      localStorage.setItem('pendingDownload',id);
      location.assign('/login.html');
      throw new Error('Your session expired. Please log in again.');
    }
    if (response.status === 401) throw new Error('Please log in to open this note.');
    if (response.status === 403) throw new Error('This note requires Premium access.');
    throw new Error('The PDF is unavailable. Please try again later.');
  }
  if (response.headers.get('content-type')?.includes('application/pdf')) {
    const name = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1];
    return {url:URL.createObjectURL(await response.blob()),name:name || 'note.pdf'};
  }
  const {url,name} = await response.json();
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.host !== trustedPDFHost || target.pathname !== '/pdf' || target.username || target.password)
    throw new Error('Unexpected PDF location');
  return {url,name};
}

async function saveNote(id) {
  const file = await pdfLink(id, true);
  // The gateway sends Content-Disposition: attachment. Let the browser stream to disk.
  const url = file.url;
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noreferrer noopener';
  link.referrerPolicy = 'no-referrer';
  document.body.append(link);
  link.click();
  link.remove();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 60000);
}
