// Staging serves /api from the same origin (or configure its dedicated host here).
// Never send staging credentials or test uploads to production.
const notesApi = ['nerdynotes.in','www.nerdynotes.in'].includes(location.hostname)
  ? 'https://nerdy-notes-backend.onrender.com/api' : location.origin + '/api';

async function pdfLink(id, download = false) {
  const token = localStorage.getItem('token');
  const endpoint = download ? 'download' : 'preview';
  const response = await fetch(notesApi + '/notes/' + endpoint + '/' + encodeURIComponent(id) + '?link=1', {
    headers:token ? {Authorization:'Bearer ' + token} : {}, cache:'no-store'
  });
  if (!response.ok) {
    if ([429,503,507].includes(response.status)) throw new Error('Storage is busy or at its limit. Please retry later.');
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
  if (target.protocol !== 'https:' || target.host !== 'nerdynotes-storage-staging.sahilkoslia2220.workers.dev' || target.username || target.password)
    throw new Error('Unexpected PDF location');
  return {url,name};
}

async function saveNote(id) {
  const file = await pdfLink(id, true);
  let url = file.url;
  if (!url.startsWith('blob:')) {
    const result = await fetch(url, {credentials:'omit',referrerPolicy:'no-referrer'});
    if (!result.ok || !result.headers.get('content-type')?.includes('application/pdf'))
      throw new Error('The download failed. Please try again.');
    url = URL.createObjectURL(await result.blob());
  }
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
