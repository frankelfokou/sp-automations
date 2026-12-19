(function (SpA) {
  'use strict';

  var U = SpA.util;

  function validateTree(projectTree) {
    var errors = [];
    if (!Array.isArray(projectTree)) return ['projectTree must be an array'];
    var depthLimit = 50;
    function walk(nodes, depth) {
      if (depth > depthLimit) {
        errors.push('tree is too deep');
        return;
      }
      nodes.forEach(function (n, i) {
        var p = 'node[' + i + ']';
        if (!U.isPlainObject(n)) {
          errors.push(p + ' is not an object');
          return;
        }
        if (typeof n.id !== 'string' || n.id.length === 0) {
          errors.push(p + '.id is missing');
        }
        if (n.k === 'f') {
          if (!Array.isArray(n.children)) {
            errors.push(p + '.children must be an array');
            return;
          }
          walk(n.children, depth + 1);
        } else if (n.k !== 'p') {
          errors.push(p + '.k invalid: ' + String(n.k));
        }
      });
    }
    walk(projectTree, 0);
    return errors;
  }

  function fromTree(projectTree) {
    var errors = validateTree(projectTree);
    if (errors.length) throw new Error('Invalid folder tree: ' + errors[0]);

    var foldersById = {};
    var folderOrder = [];
    var parentOfFolder = {};
    var projectParentFolder = {};
    var childrenOfFolder = {};

    function walk(nodes, depth, parentFolderId) {
      nodes.forEach(function (n) {
        if (n.k === 'f') {
          foldersById[n.id] = { id: n.id, name: String(n.name || n.id), depth: depth };
          folderOrder.push(n.id);
          childrenOfFolder[n.id] = [];
          if (parentFolderId) {
            parentOfFolder[n.id] = parentFolderId;
            childrenOfFolder[parentFolderId].push(n.id);
          }
          walk(n.children, depth + 1, n.id);
        } else if (n.k === 'p') {
          projectParentFolder[n.id] = parentFolderId || null;
          if (parentFolderId) childrenOfFolder[parentFolderId].projects =
            (childrenOfFolder[parentFolderId].projects || []).concat([n.id]);
        }
      });
    }
    walk(projectTree, 0, null);

    function childFolders(folderId) {
      return childrenOfFolder[folderId] || [];
    }
    function isKnownFolder(folderId) {
      return U.hasOwn(foldersById, folderId);
    }
    function projectsInFolder(folderId, includeSubfolders) {
      if (!isKnownFolder(folderId)) return [];
      var out = [];
      var own = (childrenOfFolder[folderId] && childrenOfFolder[folderId].projects) || [];
      own.forEach(function (p) {
        if (out.indexOf(p) === -1) out.push(p);
      });
      if (includeSubfolders !== false) {
        childFolders(folderId).forEach(function (cid) {
          projectsInFolder(cid, true).forEach(function (p) {
            if (out.indexOf(p) === -1) out.push(p);
          });
        });
      }
      return out;
    }
    function ancestorsOfProject(projectId) {
      var chain = [];
      var cur = projectParentFolder[projectId] || null;
      while (cur) {
        chain.unshift(cur);
        cur = parentOfFolder[cur] || null;
      }
      return chain;
    }
    function isProjectInFolder(projectId, folderId, includeSubfolders) {
      if (!isKnownFolder(folderId)) return false;
      var parent = projectParentFolder[projectId];
      if (!parent) return false;
      if (parent === folderId) return true;
      if (includeSubfolders === false) return false;
      var chain = ancestorsOfProject(projectId);
      return chain.indexOf(folderId) !== -1;
    }
    function countProjects(folderId) {
      return projectsInFolder(folderId, true).length;
    }
    function hasSubfolders(folderId) {
      return childFolders(folderId).length > 0;
    }
    function folders() {
      return folderOrder.map(function (id) {
        return {
          id: id,
          name: foldersById[id].name,
          depth: foldersById[id].depth,
          projectCount: countProjects(id),
          hasSubfolders: hasSubfolders(id),
        };
      });
    }
    function folderName(id) {
      return foldersById[id] ? foldersById[id].name : null;
    }
    function projectCount() {
      return Object.keys(projectParentFolder).length;
    }

    return {
      folders: folders,
      folderName: folderName,
      isKnownFolder: isKnownFolder,
      projectsInFolder: projectsInFolder,
      isProjectInFolder: isProjectInFolder,
      ancestorsOfProject: ancestorsOfProject,
      directProjects: function (folderId) {
        return projectsInFolder(folderId, false);
      },
      childFolders: childFolders,
      projectCount: projectCount,
      nodeCount: folderOrder.length + projectCount(),
    };
  }

  function readMenuTree(idb) {
    return new Promise(function (resolve) {
      var dbApi = idb || (typeof indexedDB !== 'undefined' ? indexedDB : null);
      if (!dbApi) {
        resolve({ ok: false, error: 'IndexedDB is not available' });
        return;
      }
      function fail(msg) {
        resolve({ ok: false, error: msg });
      }
      function openDb() {
        var req;
        try {
          req = dbApi.open('SUP_OPS');
        } catch (e) {
          fail('Cannot open SUP_OPS database: ' + (e && e.message ? e.message : e));
          return;
        }
        req.onerror = function () {
          fail('Cannot open SUP_OPS database');
        };
        req.onsuccess = function () {
          var db = req.result;
          try {
            if (!db.objectStoreNames || !db.objectStoreNames.contains('state_cache')) {
              db.close();
              fail('state_cache store not found in SUP_OPS');
              return;
            }
            var tx = db.transaction('state_cache', 'readonly');
            var getReq = tx.objectStore('state_cache').get('current');
            getReq.onerror = function () {
              db.close();
              fail('Application state read failed');
            };
            getReq.onsuccess = function () {
              var row = getReq.result;
              var tree = row && row.state && row.state.menuTree && row.state.menuTree.projectTree;
              db.close();
              if (!tree) {
                fail('menuTree missing from application state');
                return;
              }
              var errors = validateTree(tree);
              if (errors.length) {
                fail('Invalid folder tree: ' + errors[0]);
                return;
              }
              resolve({ ok: true, projectTree: tree });
            };
          } catch (e) {
            try {
              db.close();
            } catch (ignore) {
              /* keep original error */
            }
            fail('Application state read failed: ' + (e && e.message ? e.message : e));
          }
        };
      }
      if (typeof dbApi.databases === 'function') {
        var known;
        try {
          known = dbApi.databases();
        } catch (e) {
          known = null;
        }
        if (known && typeof known.then === 'function') {
          known.then(
            function (list) {
              if (!(list || []).some(function (d) {
                return d && d.name === 'SUP_OPS';
              })) {
                fail('SUP_OPS database not found');
                return;
              }
              openDb();
            },
            function () {
              openDb();
            },
          );
          return;
        }
      }
      openDb();
    });
  }

  function createManager(idb) {
    var state = {
      ok: false,
      index: null,
      error: 'Folders not loaded yet',
      at: 0,
      lastSuccessAt: 0,
      folderCount: 0,
      projectCount: 0,
    };
    function nowMs() {
      return Date.now();
    }
    return {
      async refresh(now) {
        var res = await readMenuTree(idb);
        state.at = now || nowMs();
        if (!res.ok) {
          state.ok = false;
          state.error = res.error;
          state.index = null;
          state.folderCount = 0;
          state.projectCount = 0;
          return state;
        }
        try {
          var index = fromTree(res.projectTree);
          state.ok = true;
          state.error = null;
          state.index = index;
          state.lastSuccessAt = state.at;
          state.folderCount = index.folders().length;
          state.projectCount = index.projectCount();
        } catch (e) {
          state.ok = false;
          state.error = e.message;
          state.index = null;
        }
        return state;
      },
      get() {
        return state.index;
      },
      status() {
        return {
          ok: state.ok,
          error: state.error,
          at: state.at,
          lastSuccessAt: state.lastSuccessAt,
          folderCount: state.folderCount,
          projectCount: state.projectCount,
        };
      },
      folderName(id) {
        return state.index && state.index.folderName(id);
      },
      isProjectInFolder(projectId, folderId, includeSubfolders) {
        return !!state.index && state.index.isProjectInFolder(projectId, folderId, includeSubfolders);
      },
      projectsInFolder(folderId, includeSubfolders) {
        return state.index ? state.index.projectsInFolder(folderId, includeSubfolders) : [];
      },
      list() {
        return state.index ? state.index.folders() : [];
      },
    };
  }

  SpA.folders = {
    validateTree: validateTree,
    fromTree: fromTree,
    readMenuTree: readMenuTree,
    createManager: createManager,
  };
})(SpA);
