// Minimal stand-in for the design canvas runtime: renders one exported mockup screen.
(function () {
  class DCLogic { constructor(props) { this.props = props || {}; this.state = {}; } setState() {} forceUpdate() {} }
  window.DCLogic = DCLogic;
  function run() {
    const root = document.querySelector('x-dc');
    const src = document.querySelector('script[data-dc-script]');
    const Component = new Function('DCLogic', src.textContent + '\nreturn Component;')(DCLogic);
    const vals = new Component({}).renderVals() || {};
    const lookup = (path, scope) => {
      path = path.trim();
      if (path === 'true') return true;
      if (path === 'false') return false;
      if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
      return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
    };
    const interp = (s, scope) => s.replace(/\{\{([^}]+)\}\}/g, (_, p) => { const v = lookup(p, scope); return v == null || typeof v === 'function' ? '' : String(v); });
    function processChildren(parent, scope) { Array.from(parent.childNodes).forEach((n) => processNode(n, scope)); }
    function processNode(node, scope) {
      if (node.nodeType === 3) { if (node.nodeValue.includes('{{')) node.nodeValue = interp(node.nodeValue, scope); return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'sc-for') {
        const list = lookup(node.getAttribute('list').replace(/[{}]/g, ''), scope) || [];
        const as = node.getAttribute('as') || 'item';
        const frag = document.createDocumentFragment();
        list.forEach((item, i) => {
          const holder = document.createElement('div');
          holder.innerHTML = node.innerHTML;
          processChildren(holder, Object.assign(Object.create(scope), { [as]: item, $index: i }));
          while (holder.firstChild) frag.appendChild(holder.firstChild);
        });
        node.replaceWith(frag);
        return;
      }
      if (tag === 'sc-if') {
        const v = lookup(node.getAttribute('value').replace(/[{}]/g, ''), scope);
        if (!v) { node.remove(); return; }
        processChildren(node, scope);
        node.replaceWith(...Array.from(node.childNodes));
        return;
      }
      Array.from(node.attributes).forEach((a) => {
        if (/^on/i.test(a.name)) { node.removeAttribute(a.name); return; }
        if (a.value.includes('{{')) node.setAttribute(a.name, interp(a.value, scope));
      });
      processChildren(node, scope);
    }
    // sc-for/sc-if content was parsed as live DOM; re-parse from the source HTML so loops clone cleanly.
    const holder = document.createElement('div');
    holder.innerHTML = root.innerHTML;
    processChildren(holder, Object.assign(Object.create(null), vals));
    root.innerHTML = '';
    while (holder.firstChild) root.appendChild(holder.firstChild);
    document.body.classList.add('ready');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
