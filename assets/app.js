(function () {
  "use strict";

  var state = {
    meta: null,
    brands: null,
    page: 0,
    total: 0,
    mode: "browse", // browse | search
    searchItems: null,
    filters: { brand: "", name: "", barcode: "", flag: "" },
    detailCache: {},
    idxCache: {},
    today: null,
    missingMeta: null,
    missingBrands: null,
    missingPage: 0,
    missingMode: "browse",
    missingSearchItems: null,
  };

  var MISSING_KEY = "cosmetics_missing_products_v1";

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtInt(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function fmtRate(rate) {
    return (Number(rate) * 100).toFixed(2) + "%";
  }

  function showError(msg) {
    var box = $("load-error");
    box.hidden = false;
    box.textContent = msg;
  }

  function fetchJson(path) {
    return fetch(path, { credentials: "same-origin" }).then(function (res) {
      if (!res.ok) throw new Error("加载失败：" + path + " (" + res.status + ")");
      return res.json();
    });
  }

  function markHtml(source) {
    if (source === "official" || source === "source_zh") {
      return '<span class="mark official" title="官方/来源中文">★</span>';
    }
    if (source === "display") {
      return '<span class="mark display" title="展示译名">☆</span>';
    }
    return "";
  }

  function bilingual(zh, en, source) {
    zh = zh || "";
    en = en || "";
    var same = zh && en && zh === en;
    var main = zh || en || "（无）";
    var html = escapeHtml(main) + markHtml(source);
    if (en && zh && !same) {
      html += '<div class="sub">' + escapeHtml(en) + "</div>";
    } else if (!zh && en) {
      html = escapeHtml(en);
    }
    return html;
  }

  function flagLabel(code) {
    var map = (state.meta && state.meta.flag_labels) || {};
    return map[code] || code;
  }

  function setActiveNav(name) {
    document.querySelectorAll(".nav a").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-nav") === name);
    });
  }

  function route() {
    var hash = location.hash || "#/";
    if (hash.indexOf("#/today") === 0) return showToday();
    if (hash.indexOf("#/not-found") === 0) return showNotFound();
    if (hash.indexOf("#/p/") === 0) {
      showHome();
      var id = Number(hash.replace("#/p/", ""));
      if (id) openDetail(id, false);
      return;
    }
    showHome();
  }

  function showHome() {
    setActiveNav("home");
    $("view-home").hidden = false;
    $("view-today").hidden = true;
    $("view-not-found").hidden = true;
  }

  function showToday() {
    setActiveNav("today");
    $("view-home").hidden = true;
    $("view-today").hidden = false;
    $("view-not-found").hidden = true;
    loadToday();
  }

  function showNotFound(prefill) {
    setActiveNav("not-found");
    $("view-home").hidden = true;
    $("view-today").hidden = true;
    $("view-not-found").hidden = false;
    if (prefill) {
      if (prefill.barcode != null) {
        $("missing-barcode").value = prefill.barcode;
        $("missing-filter-barcode").value = prefill.barcode;
      }
      if (prefill.name != null) {
        $("missing-name").value = prefill.name;
        $("missing-filter-name").value = prefill.name;
      }
      if (prefill.brand != null) {
        $("missing-brand").value = prefill.brand;
      }
    }
    ensureMissingCatalog()
      .then(function () {
        if (prefill && (prefill.barcode || prefill.name || prefill.brand)) {
          return runMissingSearch();
        }
        return loadMissingPage(state.missingPage || 0);
      })
      .catch(function (err) {
        showError(String(err.message || err));
      });
    renderMissingList();
  }

  function metricHtml(label, value) {
    return (
      '<div class="metric"><span class="label">' +
      escapeHtml(label) +
      '</span><span class="value">' +
      escapeHtml(value) +
      "</span></div>"
    );
  }

  function renderOverview() {
    var o = state.meta.overview;
    var mainCount = (state.meta.catalog && state.meta.catalog.main_products != null)
      ? state.meta.catalog.main_products
      : o.main_products != null
        ? o.main_products
        : o.products;
    var missCount = (state.meta.catalog && state.meta.catalog.missing_products != null)
      ? state.meta.catalog.missing_products
      : o.missing_products || 0;
    $("overview-metrics").innerHTML = [
      metricHtml("主列表产品", fmtInt(mainCount)),
      metricHtml("条码未搜到", fmtInt(missCount)),
      metricHtml("匹配率", fmtRate(o.match_rate)),
      metricHtml("当天更新", fmtInt(state.meta.today.count)),
    ].join("");
    $("footer-meta").textContent =
      "导出 " +
      (state.meta.generated_at || "") +
      " · 底库 SHA-256 " +
      (state.meta.source_db_sha256 || "");
  }

  function fillFilters() {
    var brandSelect = $("filter-brand");
    var brands = (state.brands || []).slice().sort(function (a, b) {
      return (b.count || 0) - (a.count || 0);
    });
    // Mobile-friendly: keep the heaviest brands in the select; others remain searchable by name/barcode.
    var top = brands.slice(0, 400);
    brandSelect.innerHTML =
      '<option value="">（全部品牌）</option>' +
      top
        .map(function (b) {
          var label = (b.zh || b.en) + (b.zh && b.en && b.zh !== b.en ? " / " + b.en : "");
          return (
            '<option value="' +
            escapeHtml(b.en) +
            '">' +
            escapeHtml(label) +
            "（" +
            fmtInt(b.count) +
            "）</option>"
          );
        })
        .join("");
    var flagSelect = $("filter-flag");
    var flags = (state.meta.overview && state.meta.overview.quality_flag_counts) || [];
    flagSelect.innerHTML =
      '<option value="">（全部）</option>' +
      flags
        .map(function (row) {
          return (
            '<option value="' +
            escapeHtml(row.flag) +
            '">' +
            escapeHtml(row.label) +
            "</option>"
          );
        })
        .join("");
  }

  function readFilters() {
    return {
      brand: $("filter-brand").value || "",
      name: ($("filter-name").value || "").trim(),
      barcode: ($("filter-barcode").value || "").trim(),
      flag: $("filter-flag").value || "",
    };
  }

  function renderItems(items) {
    var box = $("results");
    if (!items || !items.length) {
      box.innerHTML = '<div class="empty">无结果</div>';
      return;
    }
    box.innerHTML = items
      .map(function (item) {
        return (
          '<div class="item" tabindex="0" data-id="' +
          item.id +
          '"><div class="no">' +
          escapeHtml(item.no) +
          '</div><div><div class="title">' +
          bilingual(item.name_zh, item.name_en, item.name_src) +
          '</div><div class="sub">' +
          bilingual(item.brand_zh, item.brand_en, item.brand_src) +
          " · " +
          escapeHtml(item.barcode || "无条码") +
          " · 成分 " +
          fmtInt(item.icount || 0) +
          "</div></div></div>"
        );
      })
      .join("");
  }

  function renderPager() {
    var pager = $("pager");
    if (state.mode === "search") {
      pager.innerHTML = "";
      return;
    }
    var page = state.page;
    var pages = state.meta.list_page_count || 1;
    pager.innerHTML =
      '<button type="button" id="prev-page"' +
      (page <= 0 ? " disabled" : "") +
      ">上一页</button>" +
      "<span class=\"caption\">第 " +
      (page + 1) +
      " / " +
      pages +
      " 页（全局编号连续）</span>" +
      '<button type="button" id="next-page"' +
      (page >= pages - 1 ? " disabled" : "") +
      ">下一页</button>";
    var prev = $("prev-page");
    var next = $("next-page");
    if (prev) prev.onclick = function () { loadListPage(page - 1); };
    if (next) next.onclick = function () { loadListPage(page + 1); };
  }

  function loadListPage(page) {
    state.mode = "browse";
    state.page = Math.max(0, page);
    $("results-count").textContent = "浏览全部 · 第 " + (state.page + 1) + " 页";
    return fetchJson("data/list/" + state.page + ".json").then(function (data) {
      state.total = data.total;
      renderItems(data.items || []);
      renderPager();
    });
  }

  function searchBucket(text) {
    var s = String(text || "").toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]+/g, "");
    if (!s) return "other";
    var ch = s.charAt(0);
    if (ch >= "0" && ch <= "9") return "0-9";
    if (ch >= "a" && ch <= "z") return ch;
    if (ch >= "\u4e00" && ch <= "\u9fff") return "zh-" + (ch.charCodeAt(0) % 16).toString(16);
    return "other";
  }

  function barcodePrefix(code) {
    var digits = String(code || "").replace(/\D/g, "");
    if (!digits) return "other";
    return (digits.slice(0, 3) + "000").slice(0, 3);
  }

  function loadIdx(kind, key) {
    var path = kind === "bc" ? "data/idx/bc/" + key + ".json" : "data/idx/q/" + key + ".json";
    if (state.idxCache[path]) return Promise.resolve(state.idxCache[path]);
    return fetchJson(path)
      .then(function (data) {
        state.idxCache[path] = data;
        return data;
      })
      .catch(function () {
        state.idxCache[path] = [];
        return [];
      });
  }

  function containsCI(hay, needle) {
    return String(hay || "").toLowerCase().indexOf(String(needle || "").toLowerCase()) !== -1;
  }

  function runSearch() {
    var filters = readFilters();
    state.filters = filters;
    var has =
      filters.brand || filters.name || filters.barcode || filters.flag;
    if (!has) {
      return loadListPage(0);
    }
    state.mode = "search";
    var tasks = [];
    if (filters.barcode) {
      tasks.push(loadIdx("bc", barcodePrefix(filters.barcode)));
    }
    if (filters.name) {
      tasks.push(loadIdx("q", searchBucket(filters.name)));
    }
    if (filters.brand) {
      tasks.push(loadIdx("q", searchBucket(filters.brand)));
    }
    if (filters.flag) {
      var safeFlag = String(filters.flag).replace(/[^a-zA-Z0-9_\-]+/g, "_").slice(0, 80) || "unknown";
      tasks.push(
        fetchJson("data/idx/flag/" + safeFlag + ".json").catch(function () { return []; })
      );
    }
    return Promise.all(tasks).then(function (parts) {
      var map = {};
      function addRow(row) {
        // bc rows: [barcode, id, no, brand, name]
        // q rows: [id, no, brand_en, brand_zh, name_en, name_zh, barcode]
        var item;
        if (row.length >= 7 || typeof row[2] === "string" && row.length === 5 && filters.barcode) {
          if (row.length === 5 && filters.barcode) {
            item = {
              id: row[1],
              no: row[2],
              barcode: row[0],
              brand_zh: row[3],
              brand_en: row[3],
              name_zh: row[4],
              name_en: row[4],
              icount: 0,
            };
          } else {
            item = {
              id: row[0],
              no: row[1],
              brand_en: row[2],
              brand_zh: row[3],
              name_en: row[4],
              name_zh: row[5],
              barcode: row[6],
              icount: 0,
            };
          }
        } else if (row.length === 5) {
          item = {
            id: row[1],
            no: row[2],
            barcode: row[0],
            brand_zh: row[3],
            brand_en: row[3],
            name_zh: row[4],
            name_en: row[4],
            icount: 0,
          };
        } else {
          item = {
            id: row[0],
            no: row[1],
            brand_en: row[2],
            brand_zh: row[3],
            name_en: row[4],
            name_zh: row[5],
            barcode: row[6],
            icount: 0,
          };
        }
        map[item.id] = item;
      }
      parts.forEach(function (arr) {
        (arr || []).forEach(addRow);
      });
      // If only brand selected, ensure brand bucket loaded
      var items = Object.keys(map).map(function (k) { return map[k]; });
      items = items.filter(function (item) {
        if (filters.brand) {
          var b = filters.brand.toLowerCase();
          if (
            String(item.brand_en || "").toLowerCase() !== b &&
            String(item.brand_zh || "").toLowerCase() !== b &&
            !containsCI(item.brand_en, filters.brand) &&
            !containsCI(item.brand_zh, filters.brand)
          ) {
            // brand select uses exact en value
            if (String(item.brand_en || "") !== filters.brand) return false;
          }
        }
        if (filters.name) {
          if (
            !containsCI(item.name_en, filters.name) &&
            !containsCI(item.name_zh, filters.name) &&
            !containsCI(item.brand_en, filters.name) &&
            !containsCI(item.brand_zh, filters.name)
          ) {
            return false;
          }
        }
        if (filters.barcode) {
          var needle = filters.barcode.replace(/\D/g, "") || filters.barcode;
          if (String(item.barcode || "").indexOf(needle) === -1) return false;
        }
        return true;
      });
      // flag filter needs detail; skip unless we later hydrate. For now if flag set, hydrate from detail shards for candidates only when small
      items.sort(function (a, b) { return a.no - b.no; });

      function finish(list) {
        if (!list.length) {
          $("results-count").textContent = "0 条";
          renderItems([]);
          renderPager();
          location.hash = "#/not-found";
          showNotFound({
            barcode: filters.barcode,
            name: filters.name,
            brand: filters.brand,
          });
          // 文案强调「条码没搜到」，不是译名不合格
          return;
        }
        $("results-count").textContent = "搜索结果 " + fmtInt(list.length) + " 条（显示全局编号）";
        state.searchItems = list;
        renderItems(list.slice(0, 200));
        renderPager();
        if (list.length > 200) {
          $("results-count").textContent += "，列表先显示前 200 条";
        }
      }

      if (!filters.flag) {
        finish(items);
        return;
      }
      // hydrate flags for up to 400 candidates
      var subset = items.slice(0, 400);
      return Promise.all(
        subset.map(function (item) {
          return loadDetail(item.id).then(function (detail) {
            item.flags = (detail && detail.flags) || [];
            item.icount = detail && detail.ingredients ? detail.ingredients.length : 0;
            item.name_src = detail && detail.name_src;
            item.brand_src = detail && detail.brand_src;
            return item;
          });
        })
      ).then(function (hydrated) {
        finish(
          hydrated.filter(function (item) {
            return (item.flags || []).indexOf(filters.flag) !== -1;
          })
        );
      });
    });
  }

  function loadDetail(id) {
    var shard = Math.floor(id / ((state.meta && state.meta.detail_shard_size) || 200));
    var path = "data/detail/" + shard + ".json";
    var cached = state.detailCache[path];
    var p = cached
      ? Promise.resolve(cached)
      : fetchJson(path).then(function (data) {
          state.detailCache[path] = data;
          return data;
        });
    return p.then(function (data) {
      return data[String(id)] || null;
    });
  }

  function openDetail(id, updateHash) {
    return loadDetail(id).then(function (detail) {
      if (!detail) {
        showError("未找到产品详情：" + id);
        return;
      }
      if (updateHash !== false) {
        location.hash = "#/p/" + id;
      }
      var labels = (state.meta && state.meta.labels) || {};
      var cosingLabel = labels.cosing || "欧盟化妆品成分数据库编号（CosIng）";
      var casLabel = labels.cas || "化学文摘社登记号（CAS）";
      var flags = (detail.flags || [])
        .map(function (f) {
          return '<span class="flag">' + escapeHtml(flagLabel(f)) + "</span>";
        })
        .join(" ");
      var ings = (detail.ingredients || [])
        .map(function (ing) {
          var inci = ing.matched_inci || "";
          var inciZh = ing.matched_inci_zh || "";
          var inciHtml = bilingual(inciZh, inci, ing.inci_zh_source);
          return (
            "<tr><td>" +
            escapeHtml(ing.position) +
            "</td><td>" +
            escapeHtml(ing.raw_token || "") +
            "</td><td>" +
            inciHtml +
            '</td><td><span class="badge ' +
            escapeHtml(ing.match_status || "") +
            '">' +
            escapeHtml(
              ({ exact: "精确", synonym: "同义", unmatched: "未匹配" }[ing.match_status] ||
                ing.match_status ||
                "")
            ) +
            "</span></td><td>" +
            escapeHtml(ing.cosing_id || "—") +
            "</td><td>" +
            escapeHtml(ing.cas_no || "—") +
            "</td></tr>"
          );
        })
        .join("");
      $("detail").hidden = false;
      $("detail-body").innerHTML =
        "<dl class=\"kv\">" +
        "<dt>全局编号</dt><dd>" +
        escapeHtml(detail.no) +
        "</dd>" +
        "<dt>条形码</dt><dd>" +
        escapeHtml(detail.barcode || "（无）") +
        "</dd>" +
        "<dt>品牌</dt><dd>" +
        bilingual(detail.brand_zh, detail.brand_en, detail.brand_src) +
        "</dd>" +
        "<dt>名称</dt><dd>" +
        bilingual(detail.name_zh, detail.name_en, detail.name_src) +
        "</dd>" +
        "<dt>规格</dt><dd>" +
        escapeHtml(detail.qty || "（无）") +
        "</dd>" +
        "<dt>质量标记</dt><dd class=\"flags\">" +
        (flags || "（无）") +
        "</dd>" +
        "<dt>来源更新</dt><dd>" +
        escapeHtml(detail.source_updated_at || "（无）") +
        "</dd>" +
        "<dt>来源链接</dt><dd>" +
        (detail.source_url
          ? '<a href="' + escapeHtml(detail.source_url) + '" target="_blank" rel="noopener">Open Beauty Facts</a>'
          : "（无）") +
        "</dd>" +
        "</dl>" +
        '<div class="table-wrap"><table class="ing-table"><thead><tr>' +
        "<th>#</th><th>成分原文</th><th>匹配 INCI / 中文</th><th>状态</th><th>" +
        escapeHtml(cosingLabel) +
        "</th><th>" +
        escapeHtml(casLabel) +
        "</th></tr></thead><tbody>" +
        (ings || '<tr><td colspan="6">无成分行</td></tr>') +
        "</tbody></table></div>";
      $("detail").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function loadToday() {
    if (state.today) {
      renderToday(state.today);
      return Promise.resolve();
    }
    return fetchJson("data/today.json").then(function (data) {
      state.today = data;
      renderToday(data);
    });
  }

  function renderToday(data) {
    $("today-caption").textContent =
      (data.day || "") +
      "（Asia/Shanghai）· " +
      fmtInt(data.count || 0) +
      " 条 · 依据 " +
      ((data.rule && data.rule.field) || "source_updated_at");
    var box = $("today-list");
    var items = data.items || [];
    if (!items.length) {
      box.innerHTML = '<div class="empty">当天无更新产品</div>';
      return;
    }
    box.innerHTML = items
      .map(function (item) {
        return (
          '<div class="item" tabindex="0" data-id="' +
          item.id +
          '"><div class="no">' +
          escapeHtml(item.no) +
          '</div><div><div class="title">' +
          bilingual(item.name_zh, item.name_en, "display") +
          '</div><div class="sub">' +
          bilingual(item.brand_zh, item.brand_en, "display") +
          " · " +
          escapeHtml(item.barcode || "") +
          " · " +
          escapeHtml(item.source_updated_at || "") +
          "</div></div></div>"
        );
      })
      .join("");
  }


  function ensureMissingCatalog() {
    if (state.missingMeta && state.missingBrands) return Promise.resolve();
    return Promise.all([
      fetchJson("data/missing/meta.json"),
      fetchJson("data/missing/brands.json"),
    ]).then(function (pair) {
      state.missingMeta = pair[0];
      state.missingBrands = pair[1] || [];
      fillMissingBrandFilter();
      var total = (state.missingMeta && state.missingMeta.total) || 0;
      $("missing-caption").textContent = "条码缺失或不可靠 · 共 " + fmtInt(total) + " 条";
    });
  }

  function fillMissingBrandFilter() {
    var sel = $("missing-filter-brand");
    if (!sel) return;
    var brands = (state.missingBrands || []).slice().sort(function (a, b) {
      return (b.count || 0) - (a.count || 0);
    }).slice(0, 400);
    sel.innerHTML =
      '<option value="">（全部品牌）</option>' +
      brands
        .map(function (b) {
          var label = (b.zh || b.en) + (b.zh && b.en && b.zh !== b.en ? " / " + b.en : "");
          return (
            '<option value="' +
            escapeHtml(b.en) +
            '">' +
            escapeHtml(label) +
            "（" +
            fmtInt(b.count) +
            "）</option>"
          );
        })
        .join("");
  }

  function renderMissingItems(items) {
    var box = $("missing-catalog");
    if (!items || !items.length) {
      box.innerHTML = '<div class="empty">无结果</div>';
      return;
    }
    box.innerHTML = items
      .map(function (item) {
        return (
          '<div class="item" tabindex="0" data-id="' +
          item.id +
          '"><div class="no">' +
          escapeHtml(item.no) +
          '</div><div><div class="title">' +
          bilingual(item.name_zh, item.name_en, item.name_src) +
          '</div><div class="sub">' +
          bilingual(item.brand_zh, item.brand_en, item.brand_src) +
          " · " +
          escapeHtml(item.barcode || "无条码") +
          "</div></div></div>"
        );
      })
      .join("");
  }

  function renderMissingPager() {
    var pager = $("missing-pager");
    if (state.missingMode === "search") {
      pager.innerHTML = "";
      return;
    }
    var page = state.missingPage || 0;
    var pages = (state.missingMeta && state.missingMeta.list_page_count) || 1;
    pager.innerHTML =
      '<button type="button" id="missing-prev"' +
      (page <= 0 ? " disabled" : "") +
      ">上一页</button>" +
      '<span class="caption">第 ' +
      (page + 1) +
      " / " +
      pages +
      " 页</span>" +
      '<button type="button" id="missing-next"' +
      (page >= pages - 1 ? " disabled" : "") +
      ">下一页</button>";
    var prev = $("missing-prev");
    var next = $("missing-next");
    if (prev) prev.onclick = function () { loadMissingPage(page - 1); };
    if (next) next.onclick = function () { loadMissingPage(page + 1); };
  }

  function loadMissingPage(page) {
    state.missingMode = "browse";
    state.missingPage = Math.max(0, page);
    return fetchJson("data/missing/list/" + state.missingPage + ".json").then(function (data) {
      renderMissingItems(data.items || []);
      renderMissingPager();
      $("missing-caption").textContent =
        "条码未搜到 · 共 " + fmtInt(data.total || 0) + " 条 · 第 " + (state.missingPage + 1) + " 页";
    });
  }

  function loadMissingIdx(kind, key) {
    var path =
      kind === "bc"
        ? "data/missing/idx/bc/" + key + ".json"
        : "data/missing/idx/q/" + key + ".json";
    if (state.idxCache[path]) return Promise.resolve(state.idxCache[path]);
    return fetchJson(path)
      .then(function (data) {
        state.idxCache[path] = data;
        return data;
      })
      .catch(function () {
        state.idxCache[path] = [];
        return [];
      });
  }

  function runMissingSearch() {
    var filters = {
      brand: ($("missing-filter-brand").value || "").trim(),
      name: ($("missing-filter-name").value || "").trim(),
      barcode: ($("missing-filter-barcode").value || "").trim(),
    };
    if (!filters.brand && !filters.name && !filters.barcode) {
      return loadMissingPage(0);
    }
    state.missingMode = "search";
    var tasks = [];
    if (filters.barcode) tasks.push(loadMissingIdx("bc", barcodePrefix(filters.barcode)));
    if (filters.name) tasks.push(loadMissingIdx("q", searchBucket(filters.name)));
    if (filters.brand) tasks.push(loadMissingIdx("q", searchBucket(filters.brand)));
    return Promise.all(tasks).then(function (parts) {
      var map = {};
      parts.forEach(function (arr) {
        (arr || []).forEach(function (row) {
          var item;
          if (row.length === 5) {
            item = {
              id: row[1],
              no: row[2],
              barcode: row[0],
              brand_zh: row[3],
              brand_en: row[3],
              name_zh: row[4],
              name_en: row[4],
            };
          } else {
            item = {
              id: row[0],
              no: row[1],
              brand_en: row[2],
              brand_zh: row[3],
              name_en: row[4],
              name_zh: row[5],
              barcode: row[6],
            };
          }
          map[item.id] = item;
        });
      });
      var items = Object.keys(map).map(function (k) { return map[k]; });
      items = items.filter(function (item) {
        if (filters.brand && String(item.brand_en || "") !== filters.brand && !containsCI(item.brand_zh, filters.brand)) {
          return false;
        }
        if (filters.name) {
          if (
            !containsCI(item.name_en, filters.name) &&
            !containsCI(item.name_zh, filters.name) &&
            !containsCI(item.brand_en, filters.name) &&
            !containsCI(item.brand_zh, filters.name)
          ) {
            return false;
          }
        }
        if (filters.barcode) {
          var needle = filters.barcode.replace(/\D/g, "") || filters.barcode;
          if (String(item.barcode || "").indexOf(needle) === -1) return false;
        }
        return true;
      });
      items.sort(function (a, b) { return a.no - b.no; });
      state.missingSearchItems = items;
      $("missing-caption").textContent = "条码未搜到 · 搜索 " + fmtInt(items.length) + " 条";
      renderMissingItems(items.slice(0, 300));
      renderMissingPager();
    });
  }

  function loadMissing() {

    try {
      return JSON.parse(localStorage.getItem(MISSING_KEY) || "[]");
    } catch (e) {
      return [];
    }
  }

  function saveMissing(list) {
    localStorage.setItem(MISSING_KEY, JSON.stringify(list));
  }

  function renderMissingList() {
    var list = loadMissing();
    var box = $("missing-list");
    if (!list.length) {
      box.innerHTML = '<div class="empty">暂无本机记录</div>';
      return;
    }
    box.innerHTML = list
      .map(function (row, idx) {
        return (
          '<div class="item" data-miss="' +
          idx +
          '"><div class="no">' +
          (idx + 1) +
          '</div><div><div class="title">' +
          escapeHtml(row.name || "（无名称）") +
          '</div><div class="sub">' +
          escapeHtml(row.brand || "（无品牌）") +
          " · " +
          escapeHtml(row.barcode || "无条码") +
          " · " +
          escapeHtml(row.saved_at || "") +
          (row.note ? " · " + escapeHtml(row.note) : "") +
          "</div></div></div>"
        );
      })
      .join("");
  }

  function bindEvents() {
    $("filter-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      runSearch().catch(function (err) { showError(String(err.message || err)); });
    });
    $("filter-form").addEventListener("reset", function () {
      setTimeout(function () {
        loadListPage(0).catch(function (err) { showError(String(err.message || err)); });
      }, 0);
    });
    $("results").addEventListener("click", function (ev) {
      var item = ev.target.closest(".item[data-id]");
      if (!item) return;
      openDetail(Number(item.getAttribute("data-id")));
    });
    $("today-list").addEventListener("click", function (ev) {
      var item = ev.target.closest(".item[data-id]");
      if (!item) return;
      location.hash = "#/p/" + item.getAttribute("data-id");
    });
    $("detail-close").addEventListener("click", function () {
      $("detail").hidden = true;
      if ((location.hash || "").indexOf("#/p/") === 0) location.hash = "#/";
    });
    $("missing-filter-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      runMissingSearch().catch(function (err) { showError(String(err.message || err)); });
    });
    $("missing-filter-form").addEventListener("reset", function () {
      setTimeout(function () {
        loadMissingPage(0).catch(function (err) { showError(String(err.message || err)); });
      }, 0);
    });
    $("missing-catalog").addEventListener("click", function (ev) {
      var item = ev.target.closest(".item[data-id]");
      if (!item) return;
      openDetail(Number(item.getAttribute("data-id")));
    });
    $("missing-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var row = {
        barcode: $("missing-barcode").value.trim(),
        name: $("missing-name").value.trim(),
        brand: $("missing-brand").value.trim(),
        note: $("missing-note").value.trim(),
        saved_at: new Date().toISOString(),
      };
      if (!row.barcode && !row.name && !row.brand) return;
      var list = loadMissing();
      list.unshift(row);
      saveMissing(list.slice(0, 200));
      $("missing-note").value = "";
      renderMissingList();
    });
    $("missing-copy").addEventListener("click", function () {
      var list = loadMissing();
      var text = JSON.stringify(list, null, 2);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
    });
    $("missing-clear").addEventListener("click", function () {
      localStorage.removeItem(MISSING_KEY);
      renderMissingList();
    });
    window.addEventListener("hashchange", route);
  }

  function init() {
    bindEvents();
    Promise.all([fetchJson("data/meta.json"), fetchJson("data/brands.json")])
      .then(function (pair) {
        state.meta = pair[0];
        state.brands = pair[1];
        renderOverview();
        fillFilters();
        route();
        if (!(location.hash || "#/").length || location.hash === "#/" || location.hash === "#") {
          return loadListPage(0);
        }
      })
      .catch(function (err) {
        showError(String(err.message || err));
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
