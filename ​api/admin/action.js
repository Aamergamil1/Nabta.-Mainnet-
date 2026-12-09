<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>لوحة إدارة نبتة أفرو — Mainnet</title>
  <style>
    :root {
      --bg: #0f172a;
      --card: #1e293b;
      --card-2: #162032;
      --text: #f8fafc;
      --muted: #94a3b8;
      --green: #16a34a;
      --green-dark: #15803d;
      --orange: #ea580c;
      --red: #dc2626;
      --border: #334155;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 14px;
    }
    .container { max-width: 1050px; margin: 0 auto; }
    .topbar {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
    }
    .brand h1 { margin: 0; font-size: 18px; color: #4ade80; }
    .brand p { margin: 3px 0 0; font-size: 12px; color: var(--muted); }
    .admin-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    input, select, button {
      border-radius: 10px;
      border: 1px solid var(--border);
      padding: 9px 12px;
      font-size: 13px;
      font-family: inherit;
    }
    input, select {
      background: var(--card-2);
      color: var(--text);
    }
    button {
      background: var(--green);
      color: #fff;
      border: none;
      cursor: pointer;
      font-weight: 600;
    }
    button:hover { background: var(--green-dark); }
    button.secondary { background: #334155; }
    button.danger { background: var(--red); }
    button.warn { background: var(--orange); }
    .tabs {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 4px;
      margin-bottom: 14px;
    }
    .tab-btn {
      background: var(--card);
      color: var(--muted);
      border: 1px solid var(--border);
      white-space: nowrap;
    }
    .tab-btn.active {
      background: var(--green);
      color: #fff;
      border-color: var(--green);
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px;
    }
    .kpi .label { font-size: 12px; color: var(--muted); }
    .kpi .val { font-size: 19px; font-weight: 700; margin-top: 6px; color: #f8fafc; }
    .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
      margin-bottom: 14px;
    }
    .panel h2 { margin: 0 0 12px; font-size: 16px; }
    .table-wrap { overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      border-bottom: 1px solid var(--border);
      padding: 9px 8px;
      text-align: right;
      vertical-align: middle;
    }
    th { color: var(--muted); font-weight: 600; }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .ok { background: rgba(22, 163, 74, 0.2); color: #4ade80; }
    .warn-b { background: rgba(234, 88, 12, 0.2); color: #fb923c; }
    .err-b { background: rgba(220, 38, 38, 0.2); color: #f87171; }
    .alert {
      padding: 10px 12px;
      border-radius: 10px;
      margin-bottom: 12px;
      font-size: 13px;
      display: none;
    }
    .alert.show { display: block; }
    .alert.error { background: rgba(220, 38, 38, 0.18); border: 1px solid var(--red); color: #fecaca; }
    .alert.success { background: rgba(22, 163, 74, 0.18); border: 1px solid var(--green); color: #bbf7d0; }
    .empty { color: var(--muted); text-align: center; padding: 18px; font-size: 13px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="topbar">
      <div class="brand">
        <h1>لوحة إدارة نبتة أفرو (MAINNET)</h1>
        <p id="adminStatusText">جاهز للاتصال بقاعدة بيانات الماينت</p>
      </div>
      <div class="admin-controls">
        <input id="adminInput" type="text" value="aamergamil" placeholder="اسم المدير (مثال: aamergamil)" />
        <button id="refreshBtn" type="button">تحديث البيانات</button>
      </div>
    </div>

    <div id="alertBox" class="alert"></div>

    <div class="tabs">
      <button class="tab-btn active" data-tab="overview" type="button">النظرة العامة</button>
      <button class="tab-btn" data-tab="users" type="button">التجار والمستخدمون</button>
      <button class="tab-btn" data-tab="escrow" type="button">الطلبات والضمان</button>
      <button class="tab-btn" data-tab="finance" type="button">المالية والنزاعات</button>
    </div>

    <!-- تبويب 1: النظرة العامة -->
    <section id="tab-overview" class="tab-content">
      <div class="kpis" id="kpisGrid"></div>
      <div class="panel">
        <h2>آخر إجراءات الإدارة (Audit Logs)</h2>
        <div class="table-wrap" id="logsBox"></div>
      </div>
    </section>

    <!-- تبويب 2: التجار والمستخدمون -->
    <section id="tab-users" class="tab-content" style="display:none;">
      <div class="panel">
        <h2>قائمة التجار المسجلين في الماينت</h2>
        <div class="table-wrap" id="merchantsBox"></div>
      </div>
    </section>

    <!-- تبويب 3: الطلبات والضمان -->
    <section id="tab-escrow" class="tab-content" style="display:none;">
      <div class="panel">
        <h2>طلبات الضمان (Escrow Orders)</h2>
        <div class="table-wrap" id="ordersBox"></div>
      </div>
    </section>

    <!-- تبويب 4: المالية والنزاعات -->
    <section id="tab-finance" class="tab-content" style="display:none;">
      <div class="panel">
        <h2>طلبات السحب (Withdrawals)</h2>
        <div class="table-wrap" id="withdrawalsBox"></div>
      </div>
      <div class="panel">
        <h2>النزاعات والطلبات المعلقة</h2>
        <div class="table-wrap" id="disputesBox"></div>
      </div>
    </section>
  </div>

  <script>
    const state = {
      data: null,
      activeTab: "overview"
    };

    const $ = (id) => document.getElementById(id);

    function showAlert(msg, type = "success") {
      const box = $("alertBox");
      box.textContent = msg;
      box.className = `alert show ${type}`;
    }

    function clearAlert() {
      const box = $("alertBox");
      box.className = "alert";
      box.textContent = "";
    }

    function getAdminUsername() {
      return String($("adminInput").value || "aamergamil").trim().replace(/^@+/, "").toLowerCase();
    }

    function switchTab(tabName) {
      state.activeTab = tabName;
      document.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === tabName);
      });
      document.querySelectorAll(".tab-content").forEach((sec) => {
        sec.style.display = sec.id === `tab-${tabName}` ? "block" : "none";
      });
    }

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    async function loadOverview() {
      clearAlert();
      const adminUser = getAdminUsername();
      $("adminStatusText").textContent = `جاري التحقق من @${adminUser} وتحميل بيانات الماينت...`;

      try {
        const res = await fetch(`/api/admin/overview?admin=${encodeURIComponent(adminUser)}`, {
          headers: { "x-admin-username": adminUser }
        });
        const json = await res.json();

        if (!res.ok || !json.success) {
          $("adminStatusText").textContent = "تعذر الدخول للوحة الإدارة";
          showAlert(json.error || "فشل تحميل بيانات الإدارة", "error");
          return;
        }

        state.data = json;
        $("adminStatusText").textContent = `متصل كمدير: @${json.admin?.username || adminUser} (${json.admin?.role || "admin"}) — Mainnet`;
        renderAll();
      } catch (err) {
        $("adminStatusText").textContent = "خطأ في الاتصال بالخادم";
        showAlert(err.message || "حدث خطأ أثناء الاتصال", "error");
      }
    }

    async function runAdminAction(payload) {
      clearAlert();
      const adminUser = getAdminUsername();
      try {
        const res = await fetch("/api/admin/action", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-admin-username": adminUser
          },
          body: JSON.stringify({
            admin_username: adminUser,
            ...payload
          })
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          showAlert(json.error || "فشل تنفيذ الإجراء الإداري", "error");
          return;
        }
        showAlert(json.details || json.message || "تم تنفيذ الإجراء بنجاح", "success");
        await loadOverview();
      } catch (err) {
        showAlert(err.message || "خطأ أثناء تنفيذ الإجراء", "error");
      }
    }

    function renderAll() {
      const d = state.data;
      if (!d) return;

      const k = d.kpis || {};
      $("kpisGrid").innerHTML = `
        <div class="kpi"><div class="label">إجمالي التداولات (Pi)</div><div class="val">${k.gross_total_pi ?? 0}</div></div>
        <div class="kpi"><div class="label">الرصيد المحتجز بالضمان</div><div class="val">${k.held_pi ?? 0}</div></div>
        <div class="kpi"><div class="label">المبالغ المحررة</div><div class="val">${k.released_pi ?? 0}</div></div>
        <div class="kpi"><div class="label">عمولات المنصة (5%)</div><div class="val">${k.platform_fees_pi ?? 0}</div></div>
        <div class="kpi"><div class="label">التجار النشطون</div><div class="val">${k.active_merchants_count ?? 0} / ${k.merchants_count ?? 0}</div></div>
        <div class="kpi"><div class="label">طلبات نشطة / سحوبات معلقة</div><div class="val">${k.active_orders_count ?? 0} / ${k.pending_withdrawals_count ?? 0}</div></div>
      `;

      renderMerchants(d.merchants || []);
      renderOrders(d.orders || []);
      renderWithdrawals(d.withdrawals || []);
      renderDisputes(d.orders || []);
      renderLogs(d.audit_logs || []);
    }

    function renderMerchants(list) {
      if (!list.length) {
        $("merchantsBox").innerHTML = `<div class="empty">لا يوجد تجار مسجلون بعد في الماينت.</div>`;
        return;
      }
      const rows = list.map((m) => {
        const active = m.is_active !== false;
        return `
          <tr>
            <td>@${m.pi_username || "-"}</td>
            <td>${m.store_name || "-"}</td>
            <td>${m.country || "-"} - ${m.city || "-"}</td>
            <td><span class="badge ${active ? "ok" : "err-b"}">${active ? "نشط" : "موقوف"}</span></td>
            <td>
              <button class="${active ? "warn" : ""}" type="button"
                onclick="runAdminAction({ action: 'toggle_merchant_active', target_id: '${m.id}', is_active: ${!active} })">
                ${active ? "إيقاف التاجر" : "تفعيل التاجر"}
              </button>
            </td>
          </tr>
        `;
      }).join("");
      $("merchantsBox").innerHTML = `
        <table>
          <thead><tr><th>المستخدم</th><th>المتجر</th><th>الموقع</th><th>الحالة</th><th>إجراء</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }

    function renderOrders(list) {
      if (!list.length) {
        $("ordersBox").innerHTML = `<div class="empty">لا توجد طلبات ضمان حالياً في الماينت.</div>`;
        return;
      }
      const rows = list.map((o) => `
        <tr>
          <td>${o.item_title || o.id}</td>
          <td>@${o.buyer_username || "-"}</td>
          <td>@${o.seller_username || "-"}</td>
          <td>${o.gross_amount ?? 0} Pi</td>
          <td><span class="badge warn-b">${o.status || "-"}</span></td>
        </tr>
      `).join("");
      $("ordersBox").innerHTML = `
        <table>
          <thead><tr><th>الطلب / الصنف</th><th>المشتري</th><th>البائع</th><th>المبلغ</th><th>الحالة</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }

    function renderWithdrawals(list) {
      if (!list.length) {
        $("withdrawalsBox").innerHTML = `<div class="empty">لا توجد طلبات سحب حالياً.</div>`;
        return;
      }
      const rows = list.map((w) => {
        const isPending = w.status === "pending";
        return `
          <tr>
            <td>@${w.merchant_username || "-"}</td>
            <td>${w.amount ?? 0} Pi</td>
            <td><span class="badge ${w.status === "approved" ? "ok" : (w.status === "rejected" ? "err-b" : "warn-b")}">${w.status}</span></td>
            <td>
              ${isPending ? `
                <button type="button" onclick="runAdminAction({ action: 'approve_withdrawal', target_id: '${w.id}' })">موافقة</button>
                <button class="danger" type="button" onclick="handleRejectWithdrawal('${w.id}')">رفض</button>
              ` : "-"}
            </td>
          </tr>
        `;
      }).join("");
      $("withdrawalsBox").innerHTML = `
        <table>
          <thead><tr><th>التاجر</th><th>المبلغ</th><th>الحالة</th><th>إجراء</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }

    function handleRejectWithdrawal(id) {
      const reason = prompt("اكتب سبب رفض طلب السحب:");
      if (!reason || !reason.trim()) {
        showAlert("يجب إدخال سبب الرفض.", "error");
        return;
      }
      runAdminAction({ action: "reject_withdrawal", target_id: id, reason: reason.trim() });
    }

    function renderDisputes(orders) {
      const disputed = orders.filter((o) => o.dispute_status === "open" || o.status === "disputed" || o.status === "held_in_escrow");
      if (!disputed.length) {
        $("disputesBox").innerHTML = `<div class="empty">لا توجد نزاعات أو طلبات تحتاج حسم حالياً.</div>`;
        return;
      }
      const rows = disputed.map((o) => `
        <tr>
          <td>${o.item_title || o.id}</td>
          <td>${o.gross_amount ?? 0} Pi</td>
          <td>${o.status}</td>
          <td>
            <button type="button" onclick="runAdminAction({ action: 'resolve_dispute_seller', target_id: '${o.id}', reason: 'تحرير الضمان للتاجر' })">لصالح التاجر</button>
            <button class="warn" type="button" onclick="runAdminAction({ action: 'resolve_dispute_buyer', target_id: '${o.id}', reason: 'استرداد للمشتري' })">لصالح المشتري</button>
          </td>
        </tr>
      `).join("");
      $("disputesBox").innerHTML = `
        <table>
          <thead><tr><th>الطلب</th><th>المبلغ</th><th>الحالة</th><th>حسم النزاع</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }

    function renderLogs(logs) {
      if (!logs.length) {
        $("logsBox").innerHTML = `<div class="empty">لا توجد سجلات إدارية مسجلة بعد.</div>`;
        return;
      }
      const rows = logs.map((l) => {
        const msg = typeof l.details === "object" && l.details !== null ? (l.details.message || JSON.stringify(l.details)) : (l.details || "-");
        return `
          <tr>
            <td>@${l.admin_username || "-"}</td>
            <td>${l.action || "-"}</td>
            <td>${msg}</td>
          </tr>
        `;
      }).join("");
      $("logsBox").innerHTML = `
        <table>
          <thead><tr><th>المدير</th><th>الإجراء</th><th>التفاصيل</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }

    $("refreshBtn").addEventListener("click", loadOverview);
    window.addEventListener("DOMContentLoaded", loadOverview);
  </script>
</body>
</html>
