'use strict';

// Minimal fake DOM + bridge wiring for headless view/router tests (zero deps).

function makeNode(doc, tag) {
  const node = {
    ownerDocument: doc,
    tagName: String(tag || 'div').toUpperCase(),
    nodeType: 1,
    children: [],
    parentNode: null,
    attributes: {},
    dataset: {},
    listeners: {},
    className: '',
    _text: '',
    value: '',
    checked: false,
    disabled: false,
    selected: false,
  };
  node.appendChild = (child) => {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = node;
    node.children.push(child);
    return child;
  };
  node.removeChild = (child) => {
    const i = node.children.indexOf(child);
    if (i !== -1) node.children.splice(i, 1);
    child.parentNode = null;
    return child;
  };
  node.insertBefore = (child, ref) => {
    const i = node.children.indexOf(ref);
    child.parentNode = node;
    if (i === -1) node.children.push(child);
    else node.children.splice(i, 0, child);
    return child;
  };
  node.setAttribute = (k, v) => {
    node.attributes[k] = String(v);
    if (k === 'id') node.id = String(v);
    if (k === 'class') node.className = String(v);
  };
  node.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(node.attributes, k) ? node.attributes[k] : null);
  node.addEventListener = (type, fn) => {
    (node.listeners[type] = node.listeners[type] || []).push(fn);
  };
  node.removeEventListener = (type, fn) => {
    if (!node.listeners[type]) return;
    node.listeners[type] = node.listeners[type].filter((f) => f !== fn);
  };
  Object.defineProperty(node, 'options', {
    get() {
      const out = [];
      const walk = (n) => {
        (n.children || []).forEach((c) => {
          if (c.tagName === 'OPTION') out.push(c);
          if (c.children) walk(c);
        });
      };
      walk(node);
      return out;
    },
  });
  Object.defineProperty(node, 'firstChild', {
    get() {
      return node.children[0] || null;
    },
  });
  Object.defineProperty(node, 'type', {
    get() {
      return node.attributes.type || '';
    },
    set(v) {
      node.attributes.type = String(v);
    },
  });
  Object.defineProperty(node, 'textContent', {
    get() {
      return node._text;
    },
    set(v) {
      node._text = String(v);
      node.children = [];
    },
    configurable: true,
  });
  return node;
}

function makeFakeDom() {
  const doc = {
    body: null,
    createElement: (tag) => {
      const n = makeNode(doc, tag);
      if (n.tagName === 'INPUT') n.value = '';
      return n;
    },
    createTextNode: (text) => ({ nodeType: 3, _text: String(text), children: [], parentNode: null }),
  };
  Object.defineProperty(doc, 'documentElement', { get: () => doc.body.parentNode || doc.body });
  doc.body = makeNode(doc, 'body');
  doc.body.parentNode = makeNode(doc, 'html');
  doc.body.parentNode.appendChild(doc.body);
  doc.getElementById = (id) => {
    let found = null;
    const walk = (n) => {
      if (!n || found) return;
      if (n.id === id || (n.attributes && n.attributes.id === id)) {
        found = n;
        return;
      }
      (n.children || []).forEach(walk);
    };
    walk(doc.body);
    return found;
  };

  const win = {
    document: doc,
    listeners: {},
    location: {
      _hash: '',
      get hash() { return this._hash; },
      set hash(v) {
        const next = String(v);
        if (next === this._hash) return;
        this._hash = next;
        (win.listeners.hashchange || []).forEach((fn) => fn({}));
      },
    },
    addEventListener: (type, fn) => {
      (win.listeners[type] = win.listeners[type] || []).push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!win.listeners[type]) return;
      win.listeners[type] = win.listeners[type].filter((f) => f !== fn);
    },
  };
  win.parent = { postMessage: () => {} };
  win.confirm = () => true;
  win.emitMessage = (data) => {
    (win.listeners.message || []).slice().forEach((fn) => fn({ data }));
  };
  return { doc, win, window: win };
}

function textOf(node) {
  if (!node) return '';
  let out = node._text || '';
  (node.children || []).forEach((c) => {
    out += ' ' + textOf(c);
  });
  return out.replace(/\s+/g, ' ').trim();
}

function findAll(root, predicate) {
  const out = [];
  const walk = (n) => {
    if (!n || n.nodeType === 3) return;
    if (predicate(n)) out.push(n);
    (n.children || []).forEach(walk);
  };
  walk(root);
  return out;
}

function findByText(root, text) {
  return findAll(root, (n) => (n._text || '').trim() === text);
}

function findByRole(root, tag) {
  return findAll(root, (n) => n.tagName === String(tag).toUpperCase());
}

function findButton(root, label) {
  return findAll(root, (n) => n.tagName === 'BUTTON' && (n._text || '').trim() === label)[0] || null;
}

function click(node) {
  if (!node) throw new Error('click on missing node');
  (node.listeners.click || []).forEach((fn) => fn({ preventDefault() {}, stopPropagation() {} }));
}

function setValue(node, value) {
  node.value = value;
  (node.listeners.change || []).forEach(() => {});
  (node.listeners.input || []).forEach(() => {});
}

function change(node, value) {
  if (value !== undefined) node.value = value;
  (node.listeners.change || []).forEach((fn) => fn({ target: node }));
}

function toggle(node, checked) {
  node.checked = checked;
  (node.listeners.change || []).forEach((fn) => fn({ target: node }));
}

function input(node, value) {
  node.value = value;
  (node.listeners.input || []).forEach((fn) => fn({ target: node }));
}

module.exports = { makeFakeDom, textOf, findAll, findByText, findByRole, findButton, click, change, toggle, input, setValue };
