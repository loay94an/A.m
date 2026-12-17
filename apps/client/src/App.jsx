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
import { connectPairedDevice, deliverPendingRotations } from "./device-pairing.js";
import { savePendingRotation, loadPendingRotations } from "./pending-rotations.js";
import { rotateRevokedDeviceDomains } from "@am/devices/revocation";
import { restoreNativePassphrase, storeNativePassphrase } from "./native-vault-key.js";
import { hasPermission, filterOperationsForRole } from "@am/domain/authorization";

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
  const [initialMode, setInitialMode] = useState("owner");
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
  const [pairOffer, setPairOffer] = useState(null);
  const [signalUrl, setSignalUrl] = useState(() => localStorage.getItem("am-signal-url") || "");
  const [iceServersJson, setIceServersJson] = useState(() => localStorage.getItem("am-ice-servers") || "[]");
  const [peerRole, setPeerRole] = useState("cashier");
  const [connectionStatus, setConnectionStatus] = useState("غير متصل");
  const [trustedDevices, setTrustedDevices] = useState([]);
  const [peerChannel, setPeerChannel] = useState(null);
  const [peerSession, setPeerSession] = useState(null);
  const [connectedPeerId, setConnectedPeerId] = useState(null);
  const [remoteRole, setRemoteRole] = useState(null);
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
      const adapter = new IndexedDbAdapter({ databaseName: "am-local", storeName: "am-vault" });
      const effectivePassphrase = passphrase || await restoreNativePassphrase(adapter);
      if (!effectivePassphrase || effectivePassphrase.length < 12) throw new Error("أدخل عبارة مرور من 12 حرفاً على الأقل، أو افتحها بمفتاح Android المحفوظ بعد تسجيل الدخول الأول.");
      let deviceId = await adapter.get("am-device-id");
      if (!deviceId) {
        deviceId = "am-" + crypto.randomUUID();
        await adapter.put("am-device-id", deviceId);
      }
      const journal = new EncryptedOperationJournal({ adapter, passphrase: effectivePassphrase });
      const registry = new TrustedDeviceRegistry({ adapter, passphrase: effectivePassphrase });
      const identity = await DeviceIdentity.loadOrCreate({ deviceId, adapter, passphrase: effectivePassphrase });
      let role = await adapter.get("am-local-role");
      if (!role) { role = initialMode === "owner" ? "owner" : "staff"; await adapter.put("am-local-role", role); }
      const keyringStore = new DomainKeyring({ adapter, passphrase: effectivePassphrase });
      const keyring = role === "owner" ? await keyringStore.initialize() : await keyringStore.initializeEmpty();
      const replica = new PersistentReplica({
        journal,
        verifyOperation: async (operation) => {
          const devices = await registry.list();
          const issuer = devices.find((device) => device.deviceId === operation.deviceId) ??
            (operation.deviceId === identity.deviceId ? { deviceId, role, publicKeyJwk: identity.publicKeyJwk } : null);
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
            (operation.deviceId === identity.deviceId ? { deviceId, role, publicKeyJwk: identity.publicKeyJwk } : null);
          if (!issuer) throw new Error("تعذر التحقق من جهاز مصدر قرار الإلغاء.");
          await applyDeviceRevocation({ operation, issuerDevice: issuer, registry });
        }
      });
      await replica.restore();
      let nativeKeyStoreWarning = false;
      try { await storeNativePassphrase(adapter, effectivePassphrase); } catch { nativeKeyStoreWarning = true; }
      setVault({ adapter, journal, registry, keyring, identity, replica, deviceId, role, passphrase: effectivePassphrase });
      setTrustedDevices(await registry.list());
      setNotice(nativeKeyStoreWarning
        ? "تم فتح المخزن، لكن تعذر حفظ عبارة المرور في Android Keystore. أدخلها يدوياً في المرة القادمة."
        : "تم فتح المخزن المحلي المشفر. بيانات العمل لا تُرسل إلى خادم مركزي.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر فتح المخزن المحلي.");
    } finally { setBusy(false); }
  }

  async function addMovement(delta) {
    if (!vault) return;
    if (!hasPermission(vault.role, "inventory.adjust")) { setError("ليس لديك صلاحية تعديل المخزون."); return; }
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
      if (peerChannel && remoteRole) { const allowed = filterOperationsForRole(remoteRole, [op]); if (allowed.length) await peerChannel.sendBatch(allowed); }
      setNotice("تم حفظ حركة المخزون محلياً في السجل المشفر.");
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function postJournal(event) {
    event.preventDefault();
    if (!vault) return;
    if (!hasPermission(vault.role, "ledger.post")) { setError("ليس لديك صلاحية ترحيل القيود المحاسبية."); return; }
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
      if (peerChannel && remoteRole) { const allowed = filterOperationsForRole(remoteRole, [op]); if (allowed.length) await peerChannel.sendBatch(allowed); }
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
    if (!vault || vault.role !== "owner") return;
    try {
      const { createPairingOffer } = await import("@am/sync/pairing");
      const offer = await createPairingOffer({ deviceId: vault.deviceId });
      const image = await QRCode.toDataURL(offer.qrText, { width: 260, margin: 2, errorCorrectionLevel: "M" });
      setPairOffer(offer);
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
    const timer = setTimeout(() => { pairOffer?.expire(); setPairQr(""); setPairImage(""); setPairOffer(null); }, 90_000);
    return () => clearTimeout(timer);
  }, [pairQr, pairOffer]);

  async function startOwnerConnection() {
    if (!vault || !pairOffer || !hasPermission(vault.role, "devices.manage")) return;
    setBusy(true); setError(""); setConnectionStatus("جارٍ الاتصال بخادم الإشارة…");
    try {
      const result = await connectPairedDevice({
        vault, invitation: pairOffer, initiator: true, remoteRole: peerRole, signalingUrl, iceServers: JSON.parse(iceServersJson),
        confirmPeer: (message) => window.confirm(message),
        onState: (state) => setConnectionStatus(state)
      });
      setPeerChannel(result.peerChannel); setPeerSession(result.session); setConnectedPeerId(result.peerDeviceId); setRemoteRole(result.peerRole);
      setConnectionStatus("متصل — " + result.peerDeviceId);
      setTrustedDevices(await vault.registry.list());
      setPairOffer(null); setPairQr(""); setPairImage("");
      setNotice("تم الاقتران والتحقق من هوية الجهاز، ونُقلت العمليات المسموح بها حسب دوره.");
    } catch (e) { setConnectionStatus("غير متصل"); setError(e.message); }
    finally { setBusy(false); }
  }

  async function startScannedConnection() {
    if (!vault || !scannedPairing) return;
    setBusy(true); setError(""); setConnectionStatus("جارٍ الاتصال بخادم الإشارة…");
    try {
      const result = await connectPairedDevice({
        vault, invitation: scannedPairing, initiator: false, remoteRole: "owner", signalingUrl, iceServers: JSON.parse(iceServersJson),
        confirmPeer: (message) => window.confirm(message),
        onState: (state) => setConnectionStatus(state)
      });
      setVault((current) => ({ ...current, role: result.localRole }));
      setPeerChannel(result.peerChannel); setRemoteRole(result.peerRole);
      setConnectionStatus("متصل — " + result.peerDeviceId);
      setTrustedDevices(await vault.registry.list());
      setScannedPairing(null);
      setNotice("تم الاقتران. دور هذا الجهاز الآن: " + result.localRole);
    } catch (e) { setConnectionStatus("غير متصل"); setError(e.message); }
    finally { setBusy(false); }
  }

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
        targetRole: device.role,
        reason: "إلغاء من لوحة إدارة الأجهزة",
        identity: vault.identity
      });
      await vault.replica.applyBatch([operation]);
      const rotationKeys = await rotateRevokedDeviceDomains({
        targetRole: device.role, keyring: vault.keyring, rotationId: operation.opId
      });
      const activePeers = (await vault.registry.list())
        .filter((record) => !record.revokedAt && record.deviceId !== device.deviceId)
        .map((record) => record.deviceId);
      await savePendingRotation({
        adapter: vault.adapter, passphrase: vault.passphrase,
        rotationId: operation.opId, targetDeviceId: device.deviceId,
        targetRole: device.role, rotationKeys, pendingDeviceIds: activePeers
      });
      if (connectedPeerId === device.deviceId) {
        peerChannel?.close(new Error("This device was revoked"));
        peerSession?.close("This device was revoked");
        setPeerChannel(null); setPeerSession(null); setConnectedPeerId(null); setRemoteRole(null);
        setConnectionStatus("تم فصل الجهاز الملغى");
      } else if (peerChannel && connectedPeerId && activePeers.includes(connectedPeerId)) {
        await peerChannel.sendBatch([operation]);
        await deliverPendingRotations({ vault, peerChannel, peerDeviceId: connectedPeerId, peerRole: remoteRole });
      }
      const pending = await loadPendingRotations({ adapter: vault.adapter, passphrase: vault.passphrase });
      setTrustedDevices(await vault.registry.list());
      setNotice(pending.length
        ? "تم إلغاء الجهاز وتدوير المفاتيح محلياً. ما زال توزيع بعض المفاتيح على الأجهزة غير المتصلة معلقاً."
        : "تم إلغاء الجهاز وتدوير المفاتيح. لا توجد أجهزة أخرى تنتظر التوزيع.");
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
          <label>طريقة إعداد هذا الجهاز</label><div className="mode-choice"><label><input type="radio" name="initialMode" checked={initialMode === "owner"} onChange={() => setInitialMode("owner")} /> إنشاء محل جديد (مالك)</label><label><input type="radio" name="initialMode" checked={initialMode === "join"} onChange={() => setInitialMode("join")} /> الانضمام إلى محل موجود</label></div><p className="tiny muted">تنبيه: إذا نسيت عبارة المرور فلن يمكن استعادة البيانات المشفرة منها.</p>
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
          {NAV.filter(([id]) => id !== "accounting" || hasPermission(vault.role, "ledger.post")).filter(([id]) => id !== "inventory" || hasPermission(vault.role, "inventory.view")).filter(([id]) => id !== "staff" || hasPermission(vault.role, "staff.view")).filter(([id]) => id !== "purchases" || hasPermission(vault.role, "purchasing.view") || hasPermission(vault.role, "purchasing.receive")).filter(([id]) => id !== "sales" || hasPermission(vault.role, "sales.view") || hasPermission(vault.role, "sales.create")).filter(([id]) => id !== "devices" || hasPermission(vault.role, "devices.view") || hasPermission(vault.role, "devices.manage")).map(([id, label, icon]) => (
            <button key={id} className={active === id ? "nav-item active" : "nav-item"} onClick={() => setActive(id)}>
              <span className="nav-icon">{icon}</span><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <small>الدور: {vault.role}</small><small>الجهاز الحالي</small>
          <strong>{vault.deviceId.slice(0, 15)}…</strong>
          <small>الدور: مالك</small>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><p className="eyebrow">مساحة العمل</p><h1>{activeLabel}</h1></div>
          <div className="top-actions">
            <span className="online-pill"><i /> {connectionStatus}</span>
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

        {active === "inventory" && hasPermission(vault.role, "inventory.view") && (
          <section className="panel narrow-panel">
            <div className="panel-head"><div><h2>حركة المخزون</h2><p className="muted">تُحفظ الحركة أولاً في سجل محلي مشفر.</p></div></div>
            <label>معرّف الصنف</label><input value={productId} onChange={(e) => setProductId(e.target.value)} />
            <label>الكمية</label><input type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            <div className="button-row"><button className="primary" disabled={busy || !productId.trim() || Number(quantity) <= 0} onClick={() => addMovement(Math.abs(Number(quantity)))}>إضافة للمخزون</button><button className="secondary" disabled={busy || !productId.trim() || Number(quantity) <= 0} onClick={() => addMovement(-Math.abs(Number(quantity)))}>صرف من المخزون</button></div>
            <h3 className="subheading">الأرصدة الحالية</h3>
            {inventory.length === 0 ? <div className="empty">لا توجد أصناف مسجلة.</div> : inventory.map((item) => <div className="balance-row" key={item.id}><span>{item.id}</span><strong>{item.balance}</strong></div>)}
          </section>
        )}

        {active === "accounting" && hasPermission(vault.role, "ledger.post") && (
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
              {trustedDevices.length === 0 ? <div className="empty">لم تُسجّل أجهزة أخرى بعد.</div> : trustedDevices.map((device) => <div className="balance-row" key={device.deviceId + ":" + device.trustedAt}><span>{device.displayName} — {device.role}{device.revokedAt ? " (ملغى)" : ""}</span><strong>{device.revokedAt ? "غير موثوق" : "موثوق"}</strong>{!device.revokedAt && vault.role === "owner" && <button className="text-button" onClick={() => revokeDevice(device)}>إلغاء</button>}</div>)}
              <div className="button-row"><button className="primary" onClick={createQr} disabled={vault.role !== "owner"}>إنشاء دعوة QR مؤقتة</button><button className="secondary" onClick={() => setScanOpen(true)}>مسح رمز جهاز آخر</button></div>
              <label>الدور الذي ستمنحه للجهاز الجديد</label><select value={peerRole} onChange={(e) => setPeerRole(e.target.value)} disabled={vault.role !== "owner"}><option value="cashier">كاشير</option><option value="inventory">أمين مخزن</option><option value="accountant">محاسب</option><option value="manager">مدير</option><option value="staff">موظف</option></select>
              <label>عنوان خادم الإشارة (WSS)</label><input value={signalUrl} onChange={(e) => { setSignalUrl(e.target.value); localStorage.setItem("am-signal-url", e.target.value); }} placeholder="wss://your-signaling-host" />
              <label>إعدادات STUN/TURN بصيغة JSON</label><textarea rows="2" value={iceServersJson} onChange={(e) => { setIceServersJson(e.target.value); localStorage.setItem("am-ice-servers", e.target.value); }} placeholder='[{"urls":"stun:stun.example.com:3478"}]' />
              {scannedPairing && <div className="qr-panel"><strong>دعوة من الجهاز {scannedPairing.inviterDeviceId}</strong><small>تنتهي في {new Date(scannedPairing.expiresAt).toLocaleTimeString("ar-JO")}</small><button className="primary" disabled={busy || !signalUrl} onClick={startScannedConnection}>الاتصال بالجهاز المالك</button></div>}
              <div className="balance-row"><span>حالة الاتصال</span><strong>{connectionStatus}</strong></div>
              {pairImage && <div className="qr-panel"><img src={pairImage} alt="رمز اقتران AM" /><small>صالحة لمدة 90 ثانية. لا تشاركها إلا مع الجهاز المقصود.</small><button className="primary" disabled={busy || !signalUrl} onClick={startOwnerConnection}>ابدأ الاتصال بالجهاز</button><button className="secondary" onClick={() => { pairOffer?.expire(); setPairImage(""); setPairQr(""); setPairOffer(null); }}>إغلاق الرمز</button></div>}
              <p className="tiny muted">تأكد من تشغيل خادم الإشارة، واستخدم TURN عند الحاجة لعبور NAT. يجب مقارنة رمز التأكيد يدوياً على الجهازين.</p>
            </article>
            <article className="panel">
              <h2>حالة المزامنة</h2>
              <div className="sync-state"><span className="sync-icon">↔</span><strong>{connectionStatus}</strong><p className="muted">تُرسل العمليات المسموح بها فقط حسب دور الجهاز المقابل. نجاح الاتصال عبر الإنترنت قد يتطلب TURN.</p></div>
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
        {NAV.filter(([id]) => ["home","sales","inventory","accounting","devices","settings"].includes(id)).filter(([id]) => id !== "accounting" || hasPermission(vault.role, "ledger.post")).filter(([id]) => id !== "inventory" || hasPermission(vault.role, "inventory.view")).filter(([id]) => id !== "sales" || hasPermission(vault.role, "sales.view") || hasPermission(vault.role, "sales.create")).filter(([id]) => id !== "devices" || hasPermission(vault.role, "devices.view") || hasPermission(vault.role, "devices.manage")).map(([id,label,icon]) =>
          <button key={id} className={active === id ? "selected" : ""} onClick={() => setActive(id)}><span>{icon}</span><small>{label.split(" ")[0]}</small></button>
        )}
      </nav>
    </div>
  );
}
