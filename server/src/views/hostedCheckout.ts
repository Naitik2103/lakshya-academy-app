function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderHostedRazorpayCheckoutPage(params: {
  orderId: string;
  keyId: string;
  amountPaise: number;
  amountInr: number;
  currency: string;
  studentName: string;
  studentCode: string;
  batchName: string;
  academicYear: string;
  email?: string | null;
  mobile?: string | null;
  checkoutToken: string;
  returnUrl?: string | null;
}): string {
  const safePayload = JSON.stringify({
    orderId: params.orderId,
    keyId: params.keyId,
    amountPaise: params.amountPaise,
    amountInr: params.amountInr,
    currency: params.currency,
    studentName: params.studentName,
    studentCode: params.studentCode,
    email: params.email || '',
    mobile: params.mobile || '',
    checkoutToken: params.checkoutToken,
    returnUrl: params.returnUrl || '',
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lakshya Academy — Razorpay Checkout</title>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #F7F8F6; color: #202A32; padding: 20px; }
    .card { max-width: 460px; margin: 24px auto; background: #fff; border-radius: 16px; border: 1px solid #E3E6E2; border-top: 5px solid #238C73; padding: 24px; box-shadow: 0 8px 24px rgba(15,23,42,0.06); }
    .badge { display: inline-block; background: #EAF7F3; color: #1A6B57; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; letter-spacing: .5px; }
    h1 { font-size: 20px; margin: 12px 0 4px; color: #202A32; }
    .sub { color: #737D83; font-size: 13px; margin: 0 0 18px; }
    .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #F1F5F3; font-size: 13.5px; }
    .lbl { color: #737D83; }
    .val { font-weight: 600; color: #202A32; }
    .amt { font-size: 24px; font-weight: 800; color: #1A6B57; margin: 16px 0; text-align: center; }
    .btn { width: 100%; border: 0; border-radius: 10px; padding: 14px; font-size: 15px; font-weight: 700; cursor: pointer; background: #238C73; color: #fff; }
    .btn-sec { width: 100%; border: 1px solid #D3DBD7; border-radius: 10px; padding: 12px; font-size: 14px; font-weight: 600; cursor: pointer; background: #fff; color: #202A32; margin-top: 10px; }
    .status { margin-top: 14px; padding: 12px; border-radius: 10px; font-size: 13px; line-height: 1.5; display: none; }
    .ok { background: #ECFDF5; border: 1px solid #A7F3D0; color: #065F46; }
    .err { background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; }
    .warn { background: #FFF8E6; border: 1px solid #FDE09B; color: #92400E; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">LAKSHYA ACADEMY • OFFICIAL FEE CHECKOUT</span>
    <h1>${escapeHtml(params.studentName)}</h1>
    <p class="sub">${escapeHtml(params.studentCode)} • ${escapeHtml(params.batchName)} • AY ${escapeHtml(params.academicYear)}</p>
    <div class="row"><span class="lbl">Order Reference</span><span class="val">${escapeHtml(params.orderId)}</span></div>
    <div class="row"><span class="lbl">Accepted Methods</span><span class="val">UPI, QR, Cards, NetBanking</span></div>
    <div class="amt">₹${params.amountInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
    <button id="payBtn" class="btn">Pay Securely with Razorpay</button>
    <button id="cancelBtn" class="btn-sec">Cancel & Return</button>
    <div id="statusBox" class="status"></div>
  </div>
  <script>
    const cfg = ${safePayload};
    const statusBox = document.getElementById('statusBox');
    function showStatus(cls, text) {
      statusBox.className = 'status ' + cls;
      statusBox.style.display = 'block';
      statusBox.textContent = text;
    }
    function redirectBack(extra) {
      if (!cfg.returnUrl) return;
      const sep = cfg.returnUrl.includes('?') ? '&' : '?';
      window.location.href = cfg.returnUrl + sep + 'orderId=' + encodeURIComponent(cfg.orderId) + (extra ? '&' + extra : '');
    }
    function openCheckout() {
      if (typeof Razorpay === 'undefined') {
        showStatus('err', 'Unable to load Razorpay Checkout script. Check internet connectivity.');
        return;
      }
      const rzp = new Razorpay({
        key: cfg.keyId,
        amount: cfg.amountPaise,
        currency: cfg.currency,
        name: 'Lakshya Academy',
        description: 'Official Fee Payment (' + cfg.studentCode + ')',
        order_id: cfg.orderId,
        prefill: { name: cfg.studentName, email: cfg.email, contact: cfg.mobile },
        theme: { color: '#238C73' },
        handler: async function (resp) {
          showStatus('warn', 'Verifying payment signature with Lakshya Academy server...');
          try {
            const res = await fetch('/api/payments/razorpay/hosted-verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Checkout-Token': cfg.checkoutToken },
              body: JSON.stringify({
                orderId: resp.razorpay_order_id || cfg.orderId,
                paymentId: resp.razorpay_payment_id,
                signature: resp.razorpay_signature
              })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Verification failed');
            showStatus('ok', 'Payment verified! Receipt ' + (data.receipt?.receiptNumber || '') + ' generated.');
            setTimeout(() => redirectBack('status=VERIFIED'), 700);
          } catch (e) {
            showStatus('err', e.message || 'Verification failed');
          }
        },
        modal: {
          ondismiss: async function () {
            await fetch('/api/payments/razorpay/hosted-cancel', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Checkout-Token': cfg.checkoutToken },
              body: JSON.stringify({ orderId: cfg.orderId, reason: 'Checkout dismissed by user' })
            }).catch(() => {});
            showStatus('warn', 'Checkout cancelled. No amount was deducted.');
            setTimeout(() => redirectBack('status=CANCELLED'), 600);
          }
        }
      });
      rzp.on('payment.failed', async function (resp) {
        const reason = resp?.error?.description || 'Payment failed at Razorpay gateway';
        await fetch('/api/payments/razorpay/hosted-fail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Checkout-Token': cfg.checkoutToken },
          body: JSON.stringify({ orderId: cfg.orderId, paymentId: resp?.error?.metadata?.payment_id, reason })
        }).catch(() => {});
        showStatus('err', reason);
      });
      rzp.open();
    }
    document.getElementById('payBtn').addEventListener('click', openCheckout);
    document.getElementById('cancelBtn').addEventListener('click', async () => {
      await fetch('/api/payments/razorpay/hosted-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Checkout-Token': cfg.checkoutToken },
        body: JSON.stringify({ orderId: cfg.orderId, reason: 'User clicked cancel' })
      }).catch(() => {});
      redirectBack('status=CANCELLED');
    });
    window.addEventListener('load', () => setTimeout(openCheckout, 250));
  </script>
</body>
</html>`;
}

export function renderPublicPaymentLinkPage(token: string): string {
  const safeToken = JSON.stringify(token).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lakshya Academy — Secure Fee Payment Portal</title>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #F7F8F6; color: #202A32; padding: 18px; }
    .wrap { max-width: 480px; margin: 16px auto 40px; }
    .card { background: #fff; border: 1px solid #E3E6E2; border-radius: 16px; padding: 22px; margin-bottom: 14px; box-shadow: 0 8px 24px rgba(15,23,42,0.05); }
    .brand { border-top: 5px solid #238C73; }
    .kicker { font-size: 11px; font-weight: 800; letter-spacing: .9px; color: #1A6B57; text-transform: uppercase; }
    .tagline { font-size: 10.5px; font-weight: 700; color: #B87400; letter-spacing: .7px; margin-top: 2px; }
    h1 { font-size: 21px; margin: 10px 0 4px; }
    .muted { font-size: 13px; color: #737D83; line-height: 1.5; }
    label { display: block; font-size: 12.5px; font-weight: 700; margin: 12px 0 6px; color: #202A32; }
    input, select { width: 100%; padding: 12px 13px; border-radius: 10px; border: 1px solid #D5DDD9; font-size: 14px; background: #fff; }
    .btn { width: 100%; border: 0; border-radius: 10px; padding: 13px 16px; font-size: 14.5px; font-weight: 700; cursor: pointer; background: #238C73; color: #fff; margin-top: 12px; }
    .btn:disabled { opacity: .55; cursor: not-allowed; }
    .btn-saffron { background: #F5A600; color: #202A32; }
    .btn-sec { background: #fff; color: #202A32; border: 1px solid #CFD8D3; }
    .btn-danger { background: #FEF2F2; color: #B91C1C; border: 1px solid #FECACA; }
    .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #F0F3F1; font-size: 13.5px; gap: 12px; }
    .row .k { color: #737D83; }
    .row .v { font-weight: 700; text-align: right; }
    .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .chip { padding: 7px 11px; border-radius: 8px; border: 1px solid #C5DCD4; background: #EAF7F3; color: #1A6B57; font-size: 12px; font-weight: 700; cursor: pointer; }
    .banner { padding: 12px; border-radius: 10px; font-size: 13px; line-height: 1.5; margin-top: 12px; }
    .ok { background: #ECFDF5; border: 1px solid #A7F3D0; color: #065F46; }
    .err { background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; }
    .warn { background: #FFF8E6; border: 1px solid #FDE09B; color: #92400E; }
    .qr-box { text-align: center; background: #F7F8F6; border: 1px dashed #238C73; border-radius: 12px; padding: 14px; margin-top: 12px; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card brand">
      <div class="kicker">Lakshya Academy • Student Fee Portal</div>
      <div class="tagline">લક્ષ્ય એકેડમી • HERE WE CREATE AWAKENED MINDS</div>
      <h1>Secure Direct Fee Payment</h1>
      <p class="muted" id="portalSubtitle">Verify your Student ID or registered mobile/email with OTP to view fee details and pay securely via Razorpay.</p>
    </div>

    <div id="otpCard" class="card">
      <div class="kicker">Step 1 • Identity & OTP Verification</div>
      <label for="identifierInput">Student ID or Registered Mobile / Email</label>
      <input id="identifierInput" placeholder="e.g. LA-TEST-0001 or 9999900001" />
      <button id="reqOtpBtn" class="btn">Send 6-Digit Verification OTP</button>

      <div id="otpEntryWrap" class="hidden">
        <label for="otpInput">Enter 6-Digit OTP</label>
        <input id="otpInput" maxlength="6" inputmode="numeric" placeholder="Enter OTP" />
        <button id="verifyOtpBtn" class="btn">Verify OTP & View Fee Summary</button>
      </div>
      <div id="otpMsg"></div>
    </div>

    <div id="ledgerCard" class="card hidden">
      <div class="kicker">Student Fee Ledger</div>
      <div id="studentDetails"></div>

      <label for="amountInput">Amount to Pay (INR)</label>
      <input id="amountInput" type="number" min="1" step="0.01" />
      <div class="chips" id="amountChips"></div>

      <label for="methodSelect">Payment Method</label>
      <select id="methodSelect">
        <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
        <option value="UPI_QR">UPI QR Code Scan & Pay</option>
        <option value="CARD">Debit / Credit Card</option>
        <option value="NETBANKING">Net Banking</option>
      </select>

      <button id="payNowBtn" class="btn">Pay Now with Razorpay</button>
      <div id="payMsg"></div>
    </div>

    <div id="sandboxCard" class="card hidden">
      <div class="kicker">Razorpay Test Mode Checkout</div>
      <p class="muted" id="sandboxMeta"></p>
      <div id="qrWrap" class="qr-box hidden">
        <img id="qrImg" alt="UPI Payment QR" style="width: 190px; height: 190px; border-radius: 8px;" />
        <div class="muted" style="margin-top:6px;">Scan with UPI app in Test Mode or simulate response below</div>
      </div>
      <button id="simSuccessBtn" class="btn">Simulate Payment Success (Verify & Receipt)</button>
      <button id="simDelayBtn" class="btn btn-saffron">Simulate Delayed Webhook (4s Auto-Recovery)</button>
      <button id="simFailBtn" class="btn btn-danger">Simulate Payment Failure</button>
      <button id="simCancelBtn" class="btn btn-sec">Cancel Checkout</button>
    </div>

    <div id="receiptCard" class="card hidden">
      <div class="kicker">Official Payment Confirmation</div>
      <div id="receiptSummary" class="banner ok"></div>
      <button id="downloadPdfBtn" class="btn">Download Official PDF Receipt</button>
    </div>
  </div>

  <script>
    const linkToken = ${safeToken};
    let sessionToken = '';
    let portalData = null;
    let activeOrder = null;
    let statusTimer = null;

    function setBanner(elId, cls, html) {
      const el = document.getElementById(elId);
      el.className = 'banner ' + cls;
      el.innerHTML = html;
    }

    async function initPortal() {
      const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken));
      const data = await res.json();
      if (!res.ok) {
        document.getElementById('otpCard').innerHTML = '<div class="banner err">' + (data.error || 'Payment link unavailable') + '</div>';
      }
    }

    document.getElementById('reqOtpBtn').addEventListener('click', async () => {
      const identifier = document.getElementById('identifierInput').value.trim();
      if (!identifier) return setBanner('otpMsg', 'err', 'Please enter Student ID, registered mobile, or email.');
      const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier }),
      });
      const data = await res.json();
      if (!res.ok) return setBanner('otpMsg', 'err', data.error || 'Unable to send OTP');
      document.getElementById('otpEntryWrap').classList.remove('hidden');
      const devNote = data.devOtpPreview ? ' <br/><strong>Demo Test OTP:</strong> ' + data.devOtpPreview : '';
      setBanner('otpMsg', 'warn', 'OTP generated for ' + (data.maskedTarget || 'registered contact') + '.' + devNote);
    });

    document.getElementById('verifyOtpBtn').addEventListener('click', async () => {
      const otp = document.getElementById('otpInput').value.trim();
      const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp }),
      });
      const data = await res.json();
      if (!res.ok) return setBanner('otpMsg', 'err', data.error || 'OTP verification failed');
      sessionToken = data.paymentSessionToken;
      portalData = data.portal;
      renderLedger();
    });

    function renderLedger() {
      document.getElementById('otpCard').classList.add('hidden');
      document.getElementById('ledgerCard').classList.remove('hidden');
      const s = portalData.student;
      const a = portalData.assignment;
      document.getElementById('studentDetails').innerHTML = [
        ['Student Name', s.fullName],
        ['Student ID', s.studentCode],
        ['Batch', s.batchName],
        ['Academic Year', s.academicYear],
        ['Total Course Fees', '₹' + Number(a.totalPayable).toLocaleString('en-IN')],
        ['Previously Paid', '₹' + Number(a.paidAmount).toLocaleString('en-IN')],
        ['Pending Fee', '₹' + Number(a.remainingAmount).toLocaleString('en-IN')],
      ].map(([k, v]) => '<div class="row"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>').join('');

      const amtInput = document.getElementById('amountInput');
      const initialAmt = portalData.suggestedAmount && portalData.suggestedAmount <= a.remainingAmount
        ? portalData.suggestedAmount
        : a.remainingAmount;
      amtInput.value = String(initialAmt);
      amtInput.max = String(a.remainingAmount);
      amtInput.readOnly = !portalData.allowPartial;

      const chipsEl = document.getElementById('amountChips');
      chipsEl.innerHTML = '';
      if (portalData.allowPartial && a.remainingAmount > 0) {
        [
          ['Full Pending (₹' + Number(a.remainingAmount).toLocaleString('en-IN') + ')', Number(a.remainingAmount)],
          ...(Number(a.remainingAmount) >= 1000 ? [['Pay ₹1,000', 1000]] : []),
        ].forEach(([label, val]) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'chip';
          btn.textContent = label;
          btn.onclick = () => { amtInput.value = String(val); };
          chipsEl.appendChild(btn);
        });
      }
    }

    document.getElementById('payNowBtn').addEventListener('click', async () => {
      const amount = Number(document.getElementById('amountInput').value);
      const preferredMethod = document.getElementById('methodSelect').value;
      const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
        body: JSON.stringify({
          amount,
          paymentOption: amount >= Number(portalData.assignment.remainingAmount) ? 'FULL' : 'PARTIAL',
          preferredMethod,
        }),
      });
      const order = await res.json();
      if (!res.ok) return setBanner('payMsg', 'err', order.error || 'Could not initiate order');
      activeOrder = order;

      if (order.gatewayMode === 'razorpay_api' && typeof Razorpay !== 'undefined') {
        const rzp = new Razorpay({
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: 'Lakshya Academy',
          description: portalData.assignment.title,
          order_id: order.orderId,
          prefill: { name: order.studentName, email: order.studentEmail || '', contact: order.studentMobile || '' },
          theme: { color: '#238C73' },
          handler: async (resp) => {
            await verifyCallback(resp.razorpay_order_id || order.orderId, resp.razorpay_payment_id, resp.razorpay_signature, preferredMethod);
          },
          modal: {
            ondismiss: async () => {
              await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
                body: JSON.stringify({ orderId: order.orderId }),
              });
              setBanner('payMsg', 'warn', 'Checkout cancelled. No amount was deducted.');
            }
          }
        });
        rzp.open();
        return;
      }

      document.getElementById('sandboxCard').classList.remove('hidden');
      document.getElementById('sandboxMeta').textContent =
        'Order ' + order.orderId + ' created for ₹' + Number(order.amountInr).toLocaleString('en-IN') + ' (' + preferredMethod + ').';
      if (order.qrDataUrl) {
        document.getElementById('qrWrap').classList.remove('hidden');
        document.getElementById('qrImg').src = order.qrDataUrl;
      }
    });

    async function verifyCallback(orderId, paymentId, signature, methodDetail) {
      const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
        body: JSON.stringify({ orderId, paymentId, signature, methodDetail }),
      });
      const data = await res.json();
      if (!res.ok) return setBanner('payMsg', 'err', data.error || 'Verification failed');
      onVerified(data.receipt, data.assignment);
    }

    function onVerified(receipt, assignment) {
      if (statusTimer) clearInterval(statusTimer);
      document.getElementById('sandboxCard').classList.add('hidden');
      document.getElementById('receiptCard').classList.remove('hidden');
      if (assignment) {
        portalData.assignment.paidAmount = assignment.paidAmount;
        portalData.assignment.remainingAmount = assignment.remainingAmount;
        renderLedger();
      }
      document.getElementById('receiptSummary').innerHTML =
        '<strong>Payment Verified!</strong><br/>Receipt No: <strong>' + receipt.receiptNumber +
        '</strong><br/>Amount Paid: <strong>₹' + Number(receipt.amountPaid).toLocaleString('en-IN') +
        '</strong><br/>Remaining Balance: <strong>₹' + Number(receipt.remainingBalance).toLocaleString('en-IN') + '</strong>';
      document.getElementById('downloadPdfBtn').onclick = async () => {
        const pdfRes = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/receipts/' + receipt.id + '/pdf', {
          headers: { Authorization: 'Bearer ' + sessionToken },
        });
        const blob = await pdfRes.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Lakshya_Academy_Receipt_' + receipt.receiptNumber.replace(/[/\\\\]/g, '-') + '.pdf';
        a.click();
      };
    }

    document.getElementById('simSuccessBtn').addEventListener('click', async () => {
      if (!activeOrder?.testSimulation) return;
      const methodDetail = document.getElementById('methodSelect').value;
      await verifyCallback(
        activeOrder.orderId,
        activeOrder.testSimulation.simulatedPaymentId,
        activeOrder.testSimulation.simulatedSignature,
        methodDetail
      );
    });

    document.getElementById('simFailBtn').addEventListener('click', async () => {
      if (!activeOrder) return;
      await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/fail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
        body: JSON.stringify({ orderId: activeOrder.orderId, reason: 'Simulated UPI/bank decline in Test Mode' }),
      });
      setBanner('payMsg', 'err', 'Payment failed at gateway. No receipt generated; balance unchanged.');
      document.getElementById('sandboxCard').classList.add('hidden');
    });

    document.getElementById('simCancelBtn').addEventListener('click', async () => {
      if (!activeOrder) return;
      await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
        body: JSON.stringify({ orderId: activeOrder.orderId, reason: 'Checkout cancelled in portal' }),
      });
      setBanner('payMsg', 'warn', 'Checkout cancelled. No receipt generated.');
      document.getElementById('sandboxCard').classList.add('hidden');
    });

    document.getElementById('simDelayBtn').addEventListener('click', async () => {
      if (!activeOrder) return;
      setBanner('payMsg', 'warn', 'Waiting for delayed Razorpay webhook confirmation (4 seconds)...');
      await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/test-simulate-delay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionToken },
        body: JSON.stringify({ orderId: activeOrder.orderId, delayMs: 4000 }),
      }).catch(() => {});
      if (statusTimer) clearInterval(statusTimer);
      statusTimer = setInterval(async () => {
        const res = await fetch('/api/payment-links/public/' + encodeURIComponent(linkToken) + '/order/' + encodeURIComponent(activeOrder.orderId) + '/status', {
          headers: { Authorization: 'Bearer ' + sessionToken },
        });
        const data = await res.json();
        if (data.status === 'VERIFIED' && data.receipt) {
          onVerified(data.receipt, data.assignment);
        }
      }, 1500);
    });

    initPortal();
  </script>
</body>
</html>`;
}
