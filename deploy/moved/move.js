// The old domain: carries the saved session and settings (localStorage keys `wasteland.*`) to
// the new domain in the URL fragment, which is never sent to a server, and opens the same page
// there. The game imports them once on start (client/src/platform/move.ts).
(function () {
  var target = 'https://deadland.lol';
  var data = {};
  try {
    for (var index = 0; index < localStorage.length; index += 1) {
      var key = localStorage.key(index);
      if (key && key.indexOf('wasteland.') === 0) data[key] = localStorage.getItem(key);
    }
  } catch (error) { /* Storage blocked: nothing to carry. */ }
  var carried = Object.keys(data).length ? '#move=' + encodeURIComponent(JSON.stringify(data)) : '';
  var address = target + location.pathname + location.search + carried;
  var link = document.getElementById('move-link');
  if (link) link.href = address;
  location.replace(address);
})();
