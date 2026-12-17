import React, { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { IndexedDbAdapter } from "@am/storage";
import { EncryptedOperationJournal } from "@am/storage/journal";
import { PersistentReplica } from "@am/sync/persistent-replica";
import { createOperation } from "@am/domain";
import { DomainKeyring } from "@am/security/domain-keyring";
import { DeviceIdentity } from "@am/devices/identity";
import { TrustedDeviceRegistry } from "@am/devices";
import { applyDeviceRevocation, verifyDeviceRevocation } from "@am/devices/revocation";

const NAV = [
  ["home", "الرئيسية", "⌂"],
  ["sales", "المبيعات والكاشير", "▣"],
  ["inventory", "المخزون", "▤"],
  ["purchases", "المشتريات", "⇩"],
  ["accounting", "المحاسبة", "◫"],
  ["staff", "الموظفون", "♙"],
  ["devices", "الأجهزة والمزامنة", "⌘"],
  ["settings", "الإعدادات", "⚙"]
];

function money(minor = 0) {
  return new Intl.NumberFormat("ar-JO", { style: "currency", currency: "JOD" }).format(minor / 100);
}

function nextSequence(replica, deviceId) {
  return replica.exportOperations()
    .filter((operation) => operation.deviceId === deviceId)
    .reduce((max, operation) => Math.max(max, operation.sequence), 0) + 1;
}

export default function App() {
  const [passphrase, setPassphrase] = useState("");
  const [vault, setVault] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [active, setActive] = useState("home");
  const [dark, setDark] = useState(true);
  const [productId, setProductId] = useState("item-001");
  const [quantity, setQuantity] = useState("1");
  const [accountAmount, setAccountAmount] = useState("1.00");
  const [journalTitle, setJournalTitle] = useState("قيد افتتاحي");
  const [backupFile, setBackupFile] = useState(null);
  const [pairQr, setPairQr] = useState("");
  const [pairImage, setPairImage] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [scannedPairing, setScannedPairing] = useState(null);
  const videoRef = useRef(null);

  const operations = vault?.replica.exportOperations() ?? [];
  const inventory = useMemo(() => {
    const balances = new Map();
    for (const op of operations) {
      if (op.kind === "inventory.movement") {
        balances.set(op.payload.productId, (balances.get(op.payload.productId) ?? 0) + op.payload.quantityDelta);
      }
    }
    return [...balances.entries()].map(([id, balance]) => ({ id, balance }));
  }, [operations]);
  const ledgerCount = operations.filter((op) => op.kind === "ledger.posting").length;
  const movementCount = operations.filter((op) => op.kind === "inventory.movement").length;

  async function unlock(event) {
    event?.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (passphrase.length < 12) throw new Error("استخدم عبارة مرور محلية من 12 حرفاً على الأقل.");
      const adapter = new IndexedDbAdapter({ databaseName: "am-local", storeName: "am-vault" });
      let deviceId = await adapter.get("am-device-id");
      if (!deviceId) {
        deviceId = "am-" + crypto.randomUUID();
        await adapter.put("am-device-id", deviceId);
      }
      const journal = new EncryptedOperationJournal({ adapter, passphrase });
      const registry = new TrustedDeviceRegistry({ adapter, passphrase });
      const keyring = await new DomainKeyring({ adapter, passphrase }).initialize();
      const identity = await DeviceIdentity.loadOrCreate({ deviceId, adapter, passphrase });
      const replica = new PersistentReplica({
        journal,
        verifyOperation: async (operation) => {
          const devices = await registry.list();
          const issuer = devices.find((device) => device.deviceId === operation.deviceId) ??
            (operation.deviceId === identity.deviceId ? { deviceId, role: "owner", publicKeyJwk: identity.publicKeyJwk } : null);
          if (!issuer) return false;
          return verifyDeviceRevocation(operation, {
            issuerDeviceId: issuer.deviceId,
            issuerRole: issuer.role,
            issuerPublicKeyJwk: issuer.publicKeyJwk
          });
        },
        processOperation: async (operation) => {
          const devices = await registry.list();
          const issuer = devices.find((device) => device.deviceId === operation.deviceId) ??
            (operation.deviceId === identity.deviceId ? { deviceId, role: "owner", publicKeyJwk: identity.publicKeyJwk } : null);
          if (!issuer) throw new Error("تعذر التحقق من جهاز مصدر قرار الإلغاء.");
          const targetExists = devices.some((device) => device.deviceId === operation.payload.targetDeviceId);
          if (targetExists) await applyDeviceRevocation({ operation, issuerDevice: issuer, registry });
        }
      });
      await replica.restore();
      setVault({ adapter, journal, registry, keyring, identity, replica, deviceId, role: "owner" });
      setNotice("تم فتح المخزن المحلي المشفر. بيانات العمل لا تُرسل إلى خادم مركزي.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر فتح المخزن المحلي.");
    } finally { setBusy(false); }
  }

  async function addMovement(delta) {
    if (!vault) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const op = createOperation({
        opId: crypto.randomUUID(), deviceId: vault.deviceId,
        sequence: nextSequence(vault.replica, vault.deviceId),
        kind: "inventory.movement",
        payload: { productId: productId.trim(), quantityDelta: delta },
        createdAt: new Date().toISOString()
      });
      await vault.replica.applyBatch([op]);
      setNotice("تم حفظ حركة المخزون محلياً في السجل المشفر.");
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function postJournal(event) {
    event.preventDefault();
    if (!vault) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const amount = Math.round(Number(accountAmount) * 100);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("أدخل مبلغاً صحيحاً أكبر من صفر.");
      const op = createOperation({
        opId: crypto.randomUUID(), deviceId: vault.deviceId,
        sequence: nextSequence(vault.replica, vault.deviceId),
        kind: "ledger.posting",
        payload: {
          journalId: crypto.randomUUID(), currency: "JOD",
          lines: [
            { accountId: "cash", debitMinor: amount, creditMinor: 0 },
            { accountId: "opening-equity", debitMinor: 0, creditMinor: amount }
          ],
          memo: journalTitle
        },
        createdAt: new Date().toISOString()
      });
      await vault.replica.applyBatch([op]);
      setNotice("تم ترحيل القيد المتوازن وحفظه محلياً.");
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function exportBackup() {
    if (!vault) return;
    try {
      const { encryptJson } = await import("@am/security");
      const encrypted = await encryptJson({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        deviceId: vault.deviceId,
        operations: vault.replica.exportOperations()
      }, passphrase);
      const blob = new Blob([JSON.stringify(encrypted)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = "AM-encrypted-backup.json"; link.click();
      URL.revokeObjectURL(url);
      setNotice("تم إنشاء نسخة احتياطية مشفرة.");
    } catch (e) { setError(e.message); }
  }

  async function importBackup() {
    if (!vault || !backupFile) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { decryptJson } = await import("@am/security");
      const envelope = JSON.parse(await backupFile.text());
      const backup = await decryptJson(envelope, passphrase);
      if (backup.schemaVersion !== 1 || !Array.isArray(backup.operations)) throw new Error("صيغة النسخة الاحتياطية غير مدعومة.");
      await vault.replica.applyBatch(backup.operations);
      setNotice("تم استيراد العمليات والتحقق منها دون استبدال السجل الحالي.");
      setBackupFile(null);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function createQr() {
    if (!vault) return;
    try {
      const { createPairingOffer } = await import("@am/sync/pairing");
      const offer = await createPairingOffer({ deviceId: vault.deviceId });
      const image = await QRCode.toDataURL(offer.qrText, { width: 260, margin: 2, errorCorrectionLevel: "M" });
      setPairQr(offer.qrText); setPairImage(image);
      setNotice("دعوة الاقتران مؤقتة. لا تشارك صورة الرمز أو نصه مع أي شخص غير الجهاز المقصود.");
    } catch (e) { setError(e.message); }
  }

  useEffect(() => {
    if (!scanOpen || !vault || !videoRef.current) return;
    let active = true;
    let controls = null;
    import("@zxing/browser").then(({ BrowserQRCodeReader }) => {
      if (!active) return;
      const reader = new BrowserQRCodeReader();
      reader.decodeFromVideoDevice(undefined, videoRef.current, async (result, scanError, nextControls) => {
        controls = nextControls ?? controls;
        if (!active || !result) return;
        active = false;
        controls?.stop();
        setScanOpen(false);
        try {
          const { acceptPairingQr } = await import("@am/sync/pairing");
          const accepted = await acceptPairingQr(result.getText(), { deviceId: vault.deviceId });
          setScannedPairing(accepted);
          setNotice("تم فحص دعوة الجهاز والتحقق من صلاحيتها. لم يبدأ اتصال الأجهزة أو نقل البيانات بعد.");
        } catch (e) { setError(e.message); }
      }).then((nextControls) => { controls = nextControls; }).catch((e) => {
        if (active) { setError(e.message || "تعذر تشغيل الكاميرا."); setScanOpen(false); }
      });
    }).catch((e) => { setError(e.message); setScanOpen(false); });
    return () => { active = false; controls?.stop(); };
  }, [scanOpen, vault]);

  useEffect(() => {
    if (!pairQr) return;
    const timer = setTimeout(() => { setPairQr(""); setPairImage(""); }, 90_000);
    return () => clearTimeout(timer);
  }, [pairQr]);

  async function revokeDevice(device) {
    if (!vault || vault.role !== "owner") return;
    if (!confirm("إلغاء صلاحية الجهاز " + device.displayName + "؟")) return;
    setError(""); setNotice("");
    try {
      const { createDeviceRevocation } = await import("@am/devices/revocation");
      const operation = await createDeviceRevocation({
        opId: crypto.randomUUID(),
        sequence: nextSequence(vault.replica, vault.deviceId),
        targetDeviceId: device.deviceId,
        reason: "إلغاء من لوحة إدارة الأجهزة",
        identity: vault.identity
      });
      await vault.replica.applyBatch([operation]);
      setNotice("تم تسجيل قرار الإلغاء محلياً. يلزم إيصاله إلى بقية الأجهزة الموثوقة عند اتصالها، وتوزيع مفاتيح المجالات الجديدة قبل اعتبار الإلغاء مكتملاً.");
    } catch (e) { setError(e.message); }
  }

  if (!vault) {
    return (
      <main className="unlock-screen" dir="rtl">
        <div className="unlock-card">
          <div className="brand-mark">AM</div>
          <p className="eyebrow">إدارة الأعمال والمحاسبة</p>
          <h1>مرحباً بك في AM</h1>
          <p className="muted">افتح مخزنك المحلي المشفر. لا يتم إرسال عبارة المرور إلى أي خادم.</p>
          <form onSubmit={unlock}>
            <label htmlFor="passphrase">عبارة المرور المحلية</label>
            <input id="passphrase" type="password" autoComplete="current-password" value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)} placeholder="12 حرفاً على الأقل" />
            <button className="primary full" disabled={busy}>{busy ? "جارٍ فتح المخزن…" : "فتح AM"}</button>
          </form>
          <p className="tiny muted">تنبيه: إذا نسيت عبارة المرور فلن يمكن استعادة البيانات المشفرة منها.</p>
          {error && <p className="alert error">{error}</p>}
        </div>
      </main>
    );
  }

  const activeLabel = NAV.find(([id]) => id === active)?.[1] ?? "الرئيسية";

  return (
    <div className={dark ? "app dark" : "app"} dir="rtl">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark small">AM</div><div><strong>AM</strong><small>إدارة الأعمال</small></div></div>
        <div className="workspace"><span className="status-dot" /> نسخة محلية مشفرة</div>
        <nav>
          {NAV.map(([id, label, icon]) => (
            <button key={id} className={active === id ? "nav-item active" : "nav-item"} onClick={() => setActive(id)}>
              <span className="nav-icon">{icon}</span><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <small>الجهاز الحالي</small>
          <strong>{vault.deviceId.slice(0, 15)}…</strong>
          <small>الدور: مالك</small>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><p className="eyebrow">مساحة العمل</p><h1>{activeLabel}</h1></div>
          <div className="top-actions">
            <span className="online-pill"><i /> يعمل محلياً</span>
            <button className="icon-button" onClick={() => setDark(!dark)} title="تغيير المظهر">{dark ? "☼" : "☾"}</button>
          </div>
        </header>

        {error && <div className="alert error">{error}</div>}
        {notice && <div className="alert success">{notice}</div>}

        {active === "home" && (
          <>
            <section className="welcome-row">
              <div><h2>نظرة عامة</h2><p className="muted">ملخص البيانات المحفوظة على هذا الجهاز.</p></div>
              <span className="date-label">{new Date().toLocaleDateString("ar-JO", { dateStyle: "full" })}</span>
            </section>
            <section className="stats-grid">
              <article className="stat-card"><span>حركات المخزون</span><strong>{movementCount}</strong><small>عملية محفوظة</small></article>
              <article className="stat-card"><span>القيود المحاسبية</span><strong>{ledgerCount}</strong><small>قيد مرحّل</small></article>
              <article className="stat-card"><span>أصناف مسجلة</span><strong>{inventory.length}</strong><small>أصناف لها حركات</small></article>
              <article className="stat-card"><span>عمليات معلقة للمزامنة</span><strong>—</strong><small>تتطلب ربط أجهزة فعلياً</small></article>
            </section>
            <section className="content-grid">
              <article className="panel"><div className="panel-head"><div><h3>آخر الحركات</h3><p className="muted">من سجل العمليات المحلي</p></div><button className="text-button" onClick={() => setActive("inventory")}>إدارة المخزون</button></div>
                {operations.length === 0 ? <div className="empty">لا توجد عمليات بعد. ابدأ بإضافة حركة مخزون أو قيد محاسبي.</div> :
                  <div className="operation-list">{operations.slice(-6).reverse().map((op) => <div className="operation-row" key={op.opId}><span className="operation-type">{op.kind === "inventory.movement" ? "مخزون" : op.kind === "ledger.posting" ? "قيد محاسبي" : "إدارة جهاز"}</span><div><strong>{op.kind === "inventory.movement" ? op.payload.productId : op.payload.memo ?? op.payload.journalId ?? op.payload.targetDeviceId}</strong><small>{new Date(op.createdAt).toLocaleString("ar-JO")}</small></div><b>{op.kind === "inventory.movement" ? (op.payload.quantityDelta > 0 ? "+" : "") + op.payload.quantityDelta : "محفوظ"}</b></div>)}</div>}
              </article>
              <article className="panel"><h3>حالة الحماية</h3><div className="security-line"><span className="security-check">✓</span><div><strong>التخزين المحلي مشفر</strong><small>AES-256-GCM</small></div></div><div className="security-line"><span className="security-check">✓</span><div><strong>هوية الجهاز موجودة</strong><small>ECDSA P-256</small></div></div><div className="security-line"><span className="security-warn">!</span><div><strong>المزامنة غير مفعلة بعد</strong><small>تحتاج خادم إشارة وربط أجهزة</small></div></div></article>
            </section>
          </>
        )}

        {active === "inventory" && (
          <section className="panel narrow-panel">
            <div className="panel-head"><div><h2>حركة المخزون</h2><p className="muted">تُحفظ الحركة أولاً في سجل محلي مشفر.</p></div></div>
            <label>معرّف الصنف</label><input value={productId} onChange={(e) => setProductId(e.target.value)} />
            <label>الكمية</label><input type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            <div className="button-row"><button className="primary" disabled={busy || !productId.trim() || Number(quantity) <= 0} onClick={() => addMovement(Math.abs(Number(quantity)))}>إضافة للمخزون</button><button className="secondary" disabled={busy || !productId.trim() || Number(quantity) <= 0} onClick={() => addMovement(-Math.abs(Number(quantity)))}>صرف من المخزون</button></div>
            <h3 className="subheading">الأرصدة الحالية</h3>
            {inventory.length === 0 ? <div className="empty">لا توجد أصناف مسجلة.</div> : inventory.map((item) => <div className="balance-row" key={item.id}><span>{item.id}</span><strong>{item.balance}</strong></div>)}
          </section>
        )}

        {active === "accounting" && (
          <section className="panel narrow-panel">
            <h2>ترحيل قيد محاسبي</h2><p className="muted">نموذج أولي لقيد افتتاحي متوازن بعملة الدينار الأردني.</p>
            <form onSubmit={postJournal}>
              <label>وصف القيد</label><input value={journalTitle} onChange={(e) => setJournalTitle(e.target.value)} />
              <label>المبلغ (JOD)</label><input type="number" min="0.01" step="0.01" value={accountAmount} onChange={(e) => setAccountAmount(e.target.value)} />
              <div className="journal-preview"><span>مدين: الصندوق</span><strong>{money(Math.round(Number(accountAmount) * 100) || 0)}</strong><span>دائن: رأس المال الافتتاحي</span><strong>{money(Math.round(Number(accountAmount) * 100) || 0)}</strong></div>
              <button className="primary" disabled={busy}>ترحيل القيد</button>
            </form>
          </section>
        )}

        {active === "devices" && (
          <section className="content-grid">
            <article className="panel">
              <h2>الأجهزة الموثوقة</h2><p className="muted">تظهر الأجهزة التي تم تسجيلها بعد تأكيد الاقتران المتبادل.</p>
              <div className="empty">لم تُسجّل أجهزة أخرى بعد.</div>
              <div className="button-row"><button className="primary" onClick={createQr}>إنشاء دعوة QR مؤقتة</button><button className="secondary" onClick={() => setScanOpen(true)}>مسح رمز جهاز آخر</button></div>
              {scannedPairing && <div className="alert success">تم التحقق من دعوة الجهاز: {scannedPairing.inviterDeviceId}. تنتهي في {new Date(scannedPairing.expiresAt).toLocaleTimeString("ar-JO")}.</div>}
              {pairImage && <div className="qr-panel"><img src={pairImage} alt="رمز اقتران AM" /><small>صالحة لمدة 90 ثانية. لا تشاركها إلا مع الجهاز المقصود.</small><button className="secondary" onClick={() => { setPairImage(""); setPairQr(""); }}>إغلاق الرمز</button></div>}
              <p className="tiny muted">المتاح الآن: إنشاء الرمز ومسحه والتحقق من الدعوة. إنشاء اتصال WebRTC ونقل العمليات ما زالا قيد الربط.</p>
            </article>
            <article className="panel">
              <h2>حالة المزامنة</h2>
              <div className="sync-state"><span className="sync-icon">↔</span><strong>غير متصل بأي جهاز</strong><p className="muted">تستمر العمليات محلياً. ستتم المزامنة عند اكتمال خدمة الإشارة والاتصال المباشر.</p></div>
              <div className="balance-row"><span>العمليات المحلية</span><strong>{operations.length}</strong></div>
              <div className="balance-row"><span>نسخ احتياطية مؤكدة</span><strong>غير متاح</strong></div>
            </article>
          </section>
        )}

        {active === "sales" && <section className="panel"><h2>المبيعات والكاشير</h2><div className="empty">واجهة المبيعات والفواتير والورديات قيد التنفيذ. لم تُفعّل عمليات البيع حتى لا تُسجّل بيانات ناقصة.</div></section>}
        {active === "purchases" && <section className="panel"><h2>المشتريات</h2><div className="empty">ستُربط أوامر الشراء والاستلام بالمخزون والقيود المحاسبية في المرحلة التالية.</div></section>}
        {active === "staff" && <section className="panel"><h2>الموظفون والصلاحيات</h2><p className="muted">الأدوار الأساسية: مالك، مدير، محاسب، كاشير، أمين مخزن، موظف.</p><div className="role-grid">{["مالك","مدير","محاسب","كاشير","أمين مخزن","موظف"].map((role) => <span key={role}>{role}</span>)}</div><div className="empty">إدارة المستخدمين وتعيين الصلاحيات من الواجهة لم تُربط بعد.</div></section>}

        {active === "settings" && (
          <section className="panel narrow-panel">
            <h2>الإعدادات والنسخ الاحتياطي</h2>
            <div className="setting-row"><div><strong>المظهر الداكن</strong><small>تغيير ألوان الواجهة</small></div><button className={dark ? "toggle on" : "toggle"} onClick={() => setDark(!dark)}>{dark ? "مفعّل" : "متوقف"}</button></div>
            <div className="divider" />
            <h3>نسخة احتياطية مشفرة</h3><p className="muted">يُنشئ ملفاً مشفراً بعبارة المرور الحالية. احتفظ بنسخة خارج الهاتف.</p>
            <button className="primary full" onClick={exportBackup}>تصدير نسخة مشفرة</button>
            <label className="file-label">استيراد نسخة احتياطية<input type="file" accept="application/json,.json" onChange={(e) => setBackupFile(e.target.files?.[0] ?? null)} /></label>
            <button className="secondary full" disabled={!backupFile || busy} onClick={importBackup}>استيراد العمليات</button>
            <div className="divider" />
            <p className="tiny muted">لا تحفظ عبارة المرور على الخادم. فقدانها يعني فقدان القدرة على فك تشفير النسخة المحلية.</p>
          </section>
        )}
      </main>
      {scanOpen && <div className="modal-backdrop"><div className="scanner-modal"><div className="panel-head"><h3>مسح رمز اقتران AM</h3><button className="icon-button" onClick={() => setScanOpen(false)}>×</button></div><video ref={videoRef} className="scanner-video" muted playsInline /><p className="tiny muted">اسمح للكاميرا بالعمل ووجّهها إلى رمز QR الخاص بالجهاز الآخر.</p></div></div>}
      <nav className="mobile-nav">
        {NAV.filter(([id]) => ["home","sales","inventory","accounting","devices","settings"].includes(id)).map(([id,label,icon]) =>
          <button key={id} className={active === id ? "selected" : ""} onClick={() => setActive(id)}><span>{icon}</span><small>{label.split(" ")[0]}</small></button>
        )}
      </nav>
    </div>
  );
}
