(function (root) {
  const core = root.MeetCaptionsCore;

  function buildRow(session, options) {
    const prefix = options.classPrefix;
    const li = document.createElement('li');

    const meta = document.createElement('div');
    meta.className = `${prefix}meta`;

    const title = document.createElement('span');
    title.className = `${prefix}title`;
    title.textContent = session.title || session.meetId;

    const date = document.createElement('span');
    date.className = `${prefix}date`;
    date.textContent = core.formatSessionDate(session.startedAt);

    meta.append(title, date);

    const download = document.createElement('button');
    download.className = options.buttonClass;
    download.title = 'Download this transcript';
    download.textContent = `↓ ${session.records.length}`;
    download.addEventListener('click', () => options.onDownload(session));

    const remove = document.createElement('button');
    remove.className = options.buttonClass;
    remove.title = 'Delete this transcript';
    remove.textContent = '✕';
    remove.addEventListener('click', () => options.onDelete(session.meetId));

    li.append(meta, download, remove);
    return li;
  }

  function render(listEl, sessions, options) {
    listEl.textContent = '';
    for (const session of sessions) listEl.appendChild(buildRow(session, options));
  }

  root.MeetCaptionsPreviousList = { render };
})(typeof self !== 'undefined' ? self : this);
