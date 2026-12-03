(function () {
  "use strict";

  var FLAG_LABELS = {
    low_source_completeness: "来源完整度偏低",
    very_short_ingredient_list: "成分条数过少",
    ingredient_token_warnings: "成分切分告警",
    missing_name: "缺产品名",
    missing_brand: "缺品牌",
    missing_ingredients: "缺成分原文",
    invalid_barcode_checksum: "条形码校验失败",
    category_is_barcode: "类目写成了条形码",
    source_marked_incorrect_type: "来源标注错误品类",
    noisy_product_name: "产品名含噪声",
    brand_looks_like_company_code: "品牌字段像公司代码",
  };

  var MATCH_LABELS = {
    exact: "精确",
    synonym: "同义",
    unmatched: "未匹配",
  };

  function flagLabel(code) {
    return FLAG_LABELS[code] || code;
  }

  function matchLabel(status) {
    return MATCH_LABELS[status] || status;
  }

  function fmtInt(n) {
    return Number(n).toLocaleString("en-US");
  }

  function fmtRate(rate) {
    return (Number(rate) * 100).toFixed(2) + "%";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function textOrFallback(value, fallback) {
    if (value === null || value === undefined || value === "") {
      return fallback || "（无）";
    }
    return String(value);
  }

  function fmtShanghai(iso) {
    if (!iso) return "（无）";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso);
    var parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(date);
    var map = {};
    parts.forEach(function (part) {
      map[part.type] = part.value;
    });
    return (
      map.year +
      "-" +
      map.month +
      "-" +
      map.day +
      " " +
      map.hour +
      ":" +
      map.minute +
      ":" +
      map.second +
      "（Asia/Shanghai）"
    );
  }

  function completenessText(value) {
    if (value === null || value === undefined || value === "") return "（无）";
    return String(value);
  }

  function showError(message) {
    var box = document.getElementById("load-error");
    box.hidden = false;
    box.textContent = message;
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

  function containsCI(haystack, needle) {
    if (!haystack) return false;
    return String(haystack).toLowerCase().indexOf(String(needle).toLowerCase()) !== -1;
  }

  function barcodeDigits(value) {
    return String(value || "").replace(/\D/g, "");
  }

  function productName(product) {
    return product.name_raw ? product.name_raw : "（无名称）";
  }

  function matchesFilters(product, filters) {
    if (filters.brand && (product.brand || "") !== filters.brand) return false;
    if (filters.name) {
      var q = filters.name;
      if (!containsCI(product.name_raw, q) && !containsCI(product.name_normalized, q)) {
        return false;
      }
    }
    if (filters.barcode) {
      var raw = filters.barcode.trim();
      var digits = barcodeDigits(raw);
      var needle = digits || raw;
      var code = product.barcode || "";
      if (code.indexOf(needle) === -1 && code.indexOf(raw) === -1) return false;
    }
    if (filters.flag) {
      var flags = product.quality_flag_list || [];
      if (flags.indexOf(filters.flag) === -1) return false;
    }
    return true;
  }

  function compareProducts(a, b) {
    var brandA = a.brand || "";
    var brandB = b.brand || "";
    if (brandA < brandB) return -1;
    if (brandA > brandB) return 1;
    var nameA = a.name_raw || "";
    var nameB = b.name_raw || "";
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    var barA = a.barcode || "";
    var barB = b.barcode || "";
    if (barA < barB) return -1;
    if (barA > barB) return 1;
    return 0;
  }

  function renderOverview(snapshot) {
    var overview = snapshot.overview;
    document.getElementById("overview-metrics").innerHTML = [
      metricHtml("产品数", fmtInt(overview.products)),
      metricHtml("成分行", fmtInt(overview.composition_rows)),
      metricHtml("匹配率", fmtRate(overview.match_rate)),
      metricHtml("带质量标记的产品", fmtInt(overview.products_with_quality_flags)),
    ].join("");

    document.getElementById("overview-match").innerHTML = [
      metricHtml("精确匹配", fmtInt(overview.match_exact)),
      metricHtml("同义匹配", fmtInt(overview.match_synonym)),
      metricHtml("未匹配", fmtInt(overview.match_unmatched)),
    ].join("");

    var brands = overview.brands || [];
    var max = 1;
    brands.forEach(function (row) {
      if (row.count > max) max = row.count;
    });
    document.getElementById("brand-chart").innerHTML = brands
      .map(function (row) {
        var width = Math.max(2, Math.round((row.count / max) * 100));
        return (
          '<div class="bar-row">' +
          '<span class="name" title="' +
          escapeHtml(row.brand) +
          '">' +
          escapeHtml(row.brand) +
          "</span>" +
          '<div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:' +
          width +
          '%"></div></div>' +
          '<span class="count">' +
          fmtInt(row.count) +
          "</span>" +
          "</div>"
        );
      })
      .join("");

    document.querySelector("#brand-table tbody").innerHTML = brands
      .map(function (row) {
        return (
          "<tr><td>" +
          escapeHtml(row.brand) +
          "</td><td>" +
          fmtInt(row.count) +
          "</td></tr>"
        );
      })
      .join("");

    var flagBlock = document.getElementById("flag-block");
    var flagCounts = overview.quality_flag_counts || [];
    if (!flagCounts.length) {
      flagBlock.innerHTML = '<p class="empty">当前没有质量标记。</p>';
    } else {
      flagBlock.innerHTML =
        '<table class="plain"><thead><tr><th>标记</th><th>中文说明</th><th>产品数</th></tr></thead><tbody>' +
        flagCounts
          .map(function (row) {
            return (
              "<tr><td><code>" +
              escapeHtml(row.flag) +
              "</code></td><td>" +
              escapeHtml(row.label) +
              "</td><td>" +
              fmtInt(row.count) +
              "</td></tr>"
            );
          })
          .join("") +
        "</tbody></table>";
    }

    var run = overview.latest_ingest_run;
    var captions = [];
    if (run) {
      captions.push(
        "最近一次导入：开始 " +
          fmtShanghai(run.started_at) +
          "，结束 " +
          fmtShanghai(run.finished_at) +
          "；扫描 " +
          fmtInt(run.records_in) +
          " 行，写入 " +
          fmtInt(run.products_written) +
          " 款产品。"
      );
    }
    captions.push(
      "导出自 `" +
        (overview.db_path || "data/cosmetics_base.sqlite") +
        "` 的静态快照，不直连底库。"
    );
    document.getElementById("ingest-caption").innerHTML = captions
      .map(function (line) {
        return escapeHtml(line);
      })
      .join("<br>");

    var generated = snapshot.generated_at
      ? "本快照导出时间：" + fmtShanghai(snapshot.generated_at)
      : "";
    if (snapshot.source_db_sha256) {
      generated +=
        (generated ? "。 " : "") +
        "底库 SHA-256：" +
        snapshot.source_db_sha256;
    }
    document.getElementById("footer-meta").textContent = generated;
  }

  function fillFilters(snapshot) {
    var brandSelect = document.getElementById("filter-brand");
    var flagSelect = document.getElementById("filter-flag");
    var brands = {};
    (snapshot.overview.brands || []).forEach(function (row) {
      brands[row.brand] = true;
    });
    var brandNames = Object.keys(brands).sort();
    brandSelect.innerHTML =
      '<option value="">（全部品牌）</option>' +
      brandNames
        .map(function (name) {
          return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + "</option>";
        })
        .join("");

    var flags = snapshot.overview.quality_flag_counts || [];
    flagSelect.innerHTML =
      '<option value="">（全部）</option>' +
      flags
        .map(function (row) {
          return (
            '<option value="' +
            escapeHtml(row.flag) +
            '">' +
            escapeHtml(row.flag + " — " + row.label) +
            "</option>"
          );
        })
        .join("");
  }

  function readFilters() {
    return {
      brand: document.getElementById("filter-brand").value || "",
      name: (document.getElementById("filter-name").value || "").trim(),
      barcode: (document.getElementById("filter-barcode").value || "").trim(),
      flag: document.getElementById("filter-flag").value || "",
    };
  }

  var state = {
    products: [],
    filtered: [],
    selectedId: null,
  };

  function renderResults() {
    var tbody = document.querySelector("#results-table tbody");
    document.getElementById("results-count").innerHTML =
      "找到 <strong>" + fmtInt(state.filtered.length) + "</strong> 款产品。";
    if (!state.filtered.length) {
      tbody.innerHTML =
        '<tr><td colspan="7">没有符合条件的产品。请调整筛选条件。</td></tr>';
      return;
    }
    tbody.innerHTML = state.filtered
      .map(function (product) {
        var selected = product.product_id === state.selectedId ? " is-selected" : "";
        var flags = (product.quality_flag_list || []).map(flagLabel).join("；");
        return (
          '<tr class="' +
          selected.trim() +
          '" data-id="' +
          escapeHtml(String(product.product_id)) +
          '" tabindex="0">' +
          "<td>" +
          escapeHtml(String(product.product_id)) +
          "</td><td>" +
          escapeHtml(product.barcode || "") +
          "</td><td>" +
          escapeHtml(productName(product)) +
          "</td><td>" +
          escapeHtml(product.brand || "") +
          "</td><td>" +
          escapeHtml(product.quantity_raw || "") +
          "</td><td>" +
          fmtInt(product.ingredient_count || 0) +
          "</td><td>" +
          escapeHtml(flags) +
          "</td></tr>"
        );
      })
      .join("");
  }

  function renderDetail() {
    var box = document.getElementById("detail-body");
    if (!state.filtered.length) {
      box.innerHTML = '<p class="empty">没有符合条件的产品。请调整筛选条件。</p>';
      return;
    }
    var product = null;
    for (var i = 0; i < state.filtered.length; i++) {
      if (state.filtered[i].product_id === state.selectedId) {
        product = state.filtered[i];
        break;
      }
    }
    if (!product) {
      product = state.filtered[0];
      state.selectedId = product.product_id;
    }

    var barcodeNote =
      product.barcode_valid === 1 ? "（校验通过）" : "（校验未通过或无效）";
    var flags = product.quality_flag_list || [];
    var flagHtml = flags.length
      ? "<ul class='flag-list'>" +
        flags
          .map(function (code) {
            return (
              "<li><code>" +
              escapeHtml(code) +
              "</code> — " +
              escapeHtml(flagLabel(code)) +
              "</li>"
            );
          })
          .join("") +
        "</ul>"
      : '<p class="empty">无</p>';

    var sourceLink = product.source_product_url
      ? '<p><a href="' +
        escapeHtml(product.source_product_url) +
        '" target="_blank" rel="noopener noreferrer">在 Open Beauty Facts 查看来源页</a></p>'
      : "";
    var imageLink = product.image_url
      ? '<p><a href="' +
        escapeHtml(product.image_url) +
        '" target="_blank" rel="noopener noreferrer">产品图片链接</a></p>'
      : "";

    var ings = product.ingredients || [];
    var rows = ings
      .map(function (row) {
        var status = row.match_status || "";
        return (
          "<tr>" +
          "<td>" +
          escapeHtml(String(row.position)) +
          "</td><td>" +
          escapeHtml(row.raw_token || "") +
          "</td><td>" +
          escapeHtml(row.matched_inci || "") +
          '</td><td><span class="tag match-' +
          escapeHtml(status) +
          '">' +
          escapeHtml(matchLabel(status)) +
          "</span></td><td>" +
          escapeHtml(row.percent_text || "") +
          "</td><td>" +
          escapeHtml(row.cosing_id || "") +
          "</td><td>" +
          escapeHtml(row.cas_no || "") +
          "</td></tr>"
        );
      })
      .join("");

    box.innerHTML =
      '<div class="detail-grid">' +
      "<div>" +
      '<h3 class="detail-title">' +
      escapeHtml(productName(product)) +
      "</h3>" +
      "<ul class='meta-list'>" +
      "<li><strong>品牌：</strong>" +
      escapeHtml(textOrFallback(product.brand || product.brand_raw)) +
      "</li>" +
      "<li><strong>原始品牌字段：</strong>" +
      escapeHtml(textOrFallback(product.brand_raw, "（空）")) +
      "</li>" +
      "<li><strong>条形码：</strong>" +
      escapeHtml(textOrFallback(product.barcode)) +
      "  " +
      escapeHtml(barcodeNote) +
      "</li>" +
      "<li><strong>规格：</strong>" +
      escapeHtml(textOrFallback(product.quantity_raw)) +
      "</li>" +
      "<li><strong>类目：</strong>" +
      escapeHtml(textOrFallback(product.categories_raw)) +
      "</li>" +
      "<li><strong>国家/地区：</strong>" +
      escapeHtml(textOrFallback(product.countries_raw)) +
      "</li>" +
      "<li><strong>来源完整度：</strong>" +
      escapeHtml(completenessText(product.completeness)) +
      "</li>" +
      "</ul>" +
      sourceLink +
      "</div><div><h3>质量标记</h3>" +
      flagHtml +
      imageLink +
      "</div></div>" +
      "<h3>成分列表（" +
      fmtInt(ings.length) +
      " 条，来自包装成分原文切分）</h3>" +
      '<div class="table-wrap" style="box-shadow:none;padding:0;border:1px solid var(--line)">' +
      '<table class="data" style="min-width:680px;cursor:default">' +
      "<thead><tr><th>顺序</th><th>原始写法</th><th>匹配 INCI</th><th>匹配状态</th><th>含量</th><th>CosIng</th><th>CAS</th></tr></thead>" +
      "<tbody>" +
      (rows || '<tr><td colspan="7">无成分行</td></tr>') +
      "</tbody></table></div>";
  }

  function applyFilters(keepSelection) {
    var filters = readFilters();
    state.filtered = state.products.filter(function (product) {
      return matchesFilters(product, filters);
    });
    var stillThere = false;
    if (keepSelection && state.selectedId != null) {
      for (var i = 0; i < state.filtered.length; i++) {
        if (state.filtered[i].product_id === state.selectedId) {
          stillThere = true;
          break;
        }
      }
    }
    if (!stillThere) {
      state.selectedId = state.filtered.length ? state.filtered[0].product_id : null;
    }
    renderResults();
    renderDetail();
  }

  function selectProduct(id, scrollToDetail) {
    state.selectedId = id;
    renderResults();
    renderDetail();
    if (scrollToDetail) {
      document.getElementById("detail").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function init() {
    var snapshot = window.__COSMETICS_SNAPSHOT__;
    if (!snapshot || !snapshot.overview || !Array.isArray(snapshot.products)) {
      showError("未载入产品库快照。请通过 GitHub Pages 或本地静态服务打开本页，勿只打开残缺的 HTML 文件。");
      return;
    }

    state.products = snapshot.products.slice().sort(compareProducts);
    renderOverview(snapshot);
    fillFilters(snapshot);

    var form = document.getElementById("filter-form");
    form.addEventListener("input", function () {
      applyFilters(true);
    });
    form.addEventListener("change", function () {
      applyFilters(true);
    });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      applyFilters(true);
    });
    form.addEventListener("reset", function () {
      window.setTimeout(function () {
        applyFilters(false);
      }, 0);
    });

    document.querySelector("#results-table tbody").addEventListener("click", function (event) {
      var row = event.target.closest("tr[data-id]");
      if (!row) return;
      selectProduct(Number(row.getAttribute("data-id")), true);
    });
    document.querySelector("#results-table tbody").addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      var row = event.target.closest("tr[data-id]");
      if (!row) return;
      event.preventDefault();
      selectProduct(Number(row.getAttribute("data-id")), true);
    });

    applyFilters(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
