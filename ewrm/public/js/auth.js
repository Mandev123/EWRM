import { apiRequest, escapeHtml, setToken } from './api.js';
import { openModal, showToast } from './components.js';

export function renderAuthView(container, onLoginSuccess) {
  const openAuthModal = (initialMode = 'login') => {
    let mode = initialMode;
    let forgotStep = 1;
    let forgotEmail = '';
    let forgotCode = '';
    let devCodeHint = '';

    const renderBody = (close, modalBody) => {
      modalBody.innerHTML = `
        <div class="tabs">
          <button type="button" class="tab-btn ${mode === 'login' ? 'active' : ''}" id="modal-tab-login">Login</button>
          <button type="button" class="tab-btn ${mode === 'register' ? 'active' : ''}" id="modal-tab-register">Register</button>
          <button type="button" class="tab-btn ${mode === 'forgot' ? 'active' : ''}" id="modal-tab-forgot">Forgot Password</button>
        </div>

        ${
          mode === 'login'
            ? `
          <form id="login-form">
            <div class="field">
              <label>Username or Email</label>
              <input name="username" id="login-username" placeholder="e.g. ananya_seller" required />
            </div>
            <div class="field">
              <label>Password</label>
              <input type="password" name="password" id="login-password" placeholder="Enter password" required />
            </div>
            <div class="row-between" style="margin-bottom:0.75rem;">
              <button type="button" class="btn btn-secondary btn-sm" id="open-forgot-btn">Forgot Password?</button>
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;">Sign In</button>
          </form>

          <div class="demo-accounts">
            <strong>Quick Demo Logins (Seeded Accounts):</strong>
            <div class="demo-btn-row">
              <button type="button" class="btn btn-secondary btn-sm demo-fill" data-u="ananya_seller" data-p="Seller@123">Seller (Ananya)</button>
              <button type="button" class="btn btn-secondary btn-sm demo-fill" data-u="greenrevive_refurb" data-p="Buyer@123">Refurbisher</button>
              <button type="button" class="btn btn-secondary btn-sm demo-fill" data-u="ecoloop_recycler" data-p="Buyer@123">Recycler</button>
              <button type="button" class="btn btn-secondary btn-sm demo-fill" data-u="admin" data-p="Admin@123">System Admin</button>
            </div>
          </div>
        `
            : mode === 'forgot'
            ? `
          ${
            forgotStep === 1
              ? `
            <p class="muted" style="margin-top:0;">Enter your already registered email address. We will send a 6-digit verification code to confirm your identity.</p>
            <form id="forgot-request-form">
              <div class="field">
                <label>Registered Email Address</label>
                <input type="email" name="email" value="${escapeHtml(forgotEmail)}" placeholder="e.g. ananya@example.com" required />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;">Send Verification Code</button>
            </form>
          `
              : forgotStep === 2
              ? `
            <p class="muted" style="margin-top:0;">Enter the 6-digit verification code sent to <strong>${escapeHtml(forgotEmail)}</strong>.</p>
            ${
              devCodeHint
                ? `<div class="badge badge-info" style="border-radius:8px; padding:0.55rem 0.75rem; display:block; margin-bottom:0.75rem;">
                    Local Dev Mail Preview (configure <code>SMTP_HOST</code> for real inbox delivery): Verification Code = <strong>${escapeHtml(devCodeHint)}</strong>
                  </div>`
                : ''
            }
            <form id="forgot-verify-form">
              <div class="field">
                <label>6-Digit Verification Code</label>
                <input name="code" maxlength="6" pattern="[0-9]{6}" placeholder="Enter 6-digit code" required />
              </div>
              <div class="row-between">
                <button type="button" class="btn btn-secondary btn-sm" id="forgot-back-email">Change Email</button>
                <button type="submit" class="btn btn-primary">Verify Code</button>
              </div>
            </form>
          `
              : `
            <p class="muted" style="margin-top:0;">Email verified for <strong>${escapeHtml(forgotEmail)}</strong>. Choose your new password.</p>
            <form id="forgot-reset-form">
              <div class="field">
                <label>New Password (8+ chars, Upper, Lower, Number, Symbol)</label>
                <input type="password" name="new_password" required />
              </div>
              <div class="field">
                <label>Confirm New Password</label>
                <input type="password" name="confirm_password" required />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;">Reset Password</button>
            </form>
          `
          }
        `
            : `
          <p class="muted" style="margin-top:0;">Registrations require administrator credential verification before login (FR-1.3).</p>
          <form id="register-form">
            <div class="form-grid">
              <div class="field">
                <label>Full Name</label>
                <input name="name" required />
              </div>
              <div class="field">
                <label>Username</label>
                <input name="username" required />
              </div>
              <div class="field">
                <label>Email</label>
                <input type="email" name="email" required />
              </div>
              <div class="field">
                <label>Phone Number</label>
                <input name="phone" placeholder="+91-98XXXXXXXX" required />
              </div>
              <div class="field">
                <label>Role (FR-1.2)</label>
                <select name="role" id="reg-role">
                  <option value="seller">Seller (E-waste Owner)</option>
                  <option value="refurbisher">Refurbisher (Buyer)</option>
                  <option value="recycler">Recycler (Buyer)</option>
                </select>
              </div>
              <div class="field">
                <label>Account Type</label>
                <select name="account_type" id="reg-acct-type">
                  <option value="individual">Individual</option>
                  <option value="company">Company / Organization</option>
                </select>
              </div>
            </div>
            <div class="form-grid">
              <div class="field" id="reg-company-wrap" style="display:none;">
                <label>Company Name</label>
                <input name="company_name" />
              </div>
              <div class="field" id="reg-cert-wrap" style="display:none;">
                <label>Certification / License ID (Buyers)</label>
                <input name="certification_id" placeholder="e.g. CPCB-REF-2026-001" />
              </div>
            </div>
            <div class="field">
              <label>Service Area / City</label>
              <input name="service_area" placeholder="e.g. Guwahati, Assam" />
            </div>
            <div class="field">
              <label>Password (8+ chars, Upper, Lower, Number, Symbol)</label>
              <input type="password" name="password" required />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;">Submit Registration</button>
          </form>
        `
        }
        <div id="auth-feedback" style="margin-top:0.75rem;"></div>
      `;

      document.getElementById('modal-tab-login').onclick = () => {
        mode = 'login';
        renderBody(close, modalBody);
      };
      document.getElementById('modal-tab-register').onclick = () => {
        mode = 'register';
        renderBody(close, modalBody);
      };
      document.getElementById('modal-tab-forgot').onclick = () => {
        mode = 'forgot';
        forgotStep = 1;
        devCodeHint = '';
        renderBody(close, modalBody);
      };

      if (mode === 'login') {
        document.getElementById('open-forgot-btn').onclick = () => {
          mode = 'forgot';
          forgotStep = 1;
          devCodeHint = '';
          renderBody(close, modalBody);
        };

        modalBody.querySelectorAll('.demo-fill').forEach((btn) => {
          btn.onclick = () => {
            document.getElementById('login-username').value = btn.dataset.u;
            document.getElementById('login-password').value = btn.dataset.p;
          };
        });

        document.getElementById('login-form').onsubmit = async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const feedback = document.getElementById('auth-feedback');
          feedback.innerHTML = '';
          try {
            const res = await apiRequest('/api/auth/login', {
              method: 'POST',
              body: { username: fd.get('username'), password: fd.get('password') }
            });
            setToken(res.token);
            close();
            showToast(`Welcome back, ${res.user.name}!`, 'success');
            onLoginSuccess(res.user);
          } catch (err) {
            feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.5rem 0.75rem; display:block;">${escapeHtml(err.message)}</div>`;
          }
        };
      } else if (mode === 'forgot') {
        if (forgotStep === 1) {
          document.getElementById('forgot-request-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const feedback = document.getElementById('auth-feedback');
            feedback.innerHTML = '';
            try {
              const email = String(fd.get('email')).trim();
              const res = await apiRequest('/api/auth/forgot-password', {
                method: 'POST',
                body: { email }
              });
              forgotEmail = res.email;
              devCodeHint = res.dev_verification_code || '';
              forgotStep = 2;
              showToast(res.message, 'success');
              renderBody(close, modalBody);
            } catch (err) {
              feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.5rem 0.75rem; display:block;">${escapeHtml(err.message)}</div>`;
            }
          };
        } else if (forgotStep === 2) {
          document.getElementById('forgot-back-email').onclick = () => {
            forgotStep = 1;
            devCodeHint = '';
            renderBody(close, modalBody);
          };
          document.getElementById('forgot-verify-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const feedback = document.getElementById('auth-feedback');
            feedback.innerHTML = '';
            try {
              const code = String(fd.get('code')).trim();
              await apiRequest('/api/auth/verify-reset-code', {
                method: 'POST',
                body: { email: forgotEmail, code }
              });
              forgotCode = code;
              forgotStep = 3;
              renderBody(close, modalBody);
            } catch (err) {
              feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.5rem 0.75rem; display:block;">${escapeHtml(err.message)}</div>`;
            }
          };
        } else {
          document.getElementById('forgot-reset-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const feedback = document.getElementById('auth-feedback');
            feedback.innerHTML = '';
            const new_password = fd.get('new_password');
            const confirm_password = fd.get('confirm_password');
            if (new_password !== confirm_password) {
              feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.5rem 0.75rem; display:block;">Passwords do not match.</div>`;
              return;
            }
            try {
              await apiRequest('/api/auth/reset-password', {
                method: 'POST',
                body: { email: forgotEmail, code: forgotCode, new_password }
              });
              showToast('Password reset successfully. Please sign in with your new password.', 'success');
              mode = 'login';
              forgotStep = 1;
              forgotCode = '';
              devCodeHint = '';
              renderBody(close, modalBody);
              const userInput = document.getElementById('login-username');
              if (userInput) userInput.value = forgotEmail;
            } catch (err) {
              feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.5rem 0.75rem; display:block;">${escapeHtml(err.message)}</div>`;
            }
          };
        }
      } else {
        const roleSel = document.getElementById('reg-role');
        const acctSel = document.getElementById('reg-acct-type');
        const syncFields = () => {
          document.getElementById('reg-cert-wrap').style.display =
            roleSel.value === 'refurbisher' || roleSel.value === 'recycler' ? 'flex' : 'none';
          document.getElementById('reg-company-wrap').style.display =
            acctSel.value === 'company' ? 'flex' : 'none';
        };
        roleSel.onchange = syncFields;
        acctSel.onchange = syncFields;
        syncFields();

        document.getElementById('register-form').onsubmit = async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const feedback = document.getElementById('auth-feedback');
          feedback.innerHTML = '';
          try {
            const res = await apiRequest('/api/auth/register', {
              method: 'POST',
              body: {
                name: fd.get('name'),
                username: fd.get('username'),
                email: fd.get('email'),
                phone: fd.get('phone'),
                role: fd.get('role'),
                account_type: fd.get('account_type'),
                company_name: fd.get('company_name') || null,
                certification_id: fd.get('certification_id') || null,
                service_area: fd.get('service_area') || null,
                password: fd.get('password')
              }
            });
            feedback.innerHTML = `<div class="badge badge-success" style="border-radius:8px; padding:0.6rem 0.8rem; display:block;">${escapeHtml(res.message)}</div>`;
            e.target.reset();
          } catch (err) {
            feedback.innerHTML = `<div class="badge badge-danger" style="border-radius:8px; padding:0.6rem 0.8rem; display:block;">${escapeHtml(err.message)}</div>`;
          }
        };
      }
    };

    openModal('Access Your EWRM Account', '<div id="auth-modal-inner"></div>', (close, body) => {
      renderBody(close, body);
    });
  };

  container.innerHTML = `
    <div class="home-page">
      <header class="home-navbar">
        <div class="brand">
          <div class="brand-mark">EW</div>
          <span>EWRM — Electronic Waste Reverse Marketplace</span>
        </div>

        <nav class="home-nav-links" aria-label="Main navigation">
          <a href="#overview">Overview</a>
          <a href="#how-it-works">How It Works</a>
          <a href="#gallery">Gallery</a>
          <a href="/docs/seller-guide.pdf" target="_blank">Seller Guide</a>
          <a href="/docs/buyer-guide.pdf" target="_blank">Buyer Guide</a>
        </nav>

        <div class="home-nav-actions">
          <button type="button" class="nav-pill" id="nav-register-btn">Register</button>
          <button type="button" class="btn-nav-login" id="nav-login-btn">Login</button>
        </div>
      </header>

      <section class="home-hero" id="overview">
        <div class="home-hero-inner">
          <div>
            <span class="badge badge-info" style="background:rgba(20,184,166,0.2); color:#a7f3d0;">Circular Economy Platform · Version 1.0</span>
            <h1>Turn Unwanted Electronics Into Certified Circular Value</h1>
            <p class="home-hero-desc">
              The <strong>Electronic Waste Reverse Marketplace (EWRM)</strong> connects individuals and organizations holding non-functioning or unused electronics with <strong>verified refurbishers and recyclers</strong>. Instead of guessing scrap rates, sellers list their devices, receive an administrator-approved base valuation, and let certified buyers compete with transparent offers and scheduled doorstep pickups.
            </p>
            <div style="display:flex; flex-wrap:wrap; gap:0.75rem;">
              <button type="button" class="btn-nav-login" id="hero-login-btn">Login to Dashboard</button>
              <button type="button" class="nav-pill" id="hero-register-btn">Create an Account</button>
            </div>
          </div>

          <div class="home-hero-highlights">
            <div class="home-highlight-card">
              <strong>Fair Base Valuation</strong><br />
              Administrators inspect condition, specifications, and purchase bills to publish an approved base price before bidding opens.
            </div>
            <div class="home-highlight-card">
              <strong>Competitive Reverse Offers</strong><br />
              Verified Refurbishers &amp; Recyclers submit offers with expected pickup times so sellers choose the offer that best fits their goals.
            </div>
            <div class="home-highlight-card">
              <strong>Verified Payments &amp; Pickup Tracking</strong><br />
              Unique transaction IDs, admin payment review, pickup confirmation, and live refurbishment or recycling milestones.
            </div>
          </div>
        </div>
      </section>

      <section class="home-section" id="how-it-works">
        <div class="home-section-header">
          <h2>How EWRM Works</h2>
          <p class="muted">A transparent reverse marketplace workflow built for accountability and sustainable recovery.</p>
        </div>
        <div class="workflow-grid">
          <div class="workflow-step">
            <div class="workflow-num">1</div>
            <strong>List Your E-Waste</strong>
            <p class="muted" style="margin:0.35rem 0 0;">Verified sellers submit device specs, condition, photos, purchase bill, and pickup preferences.</p>
          </div>
          <div class="workflow-step">
            <div class="workflow-num">2</div>
            <strong>Admin Valuation</strong>
            <p class="muted" style="margin:0.35rem 0 0;">System administrators review condition details and approve a transparent base price.</p>
          </div>
          <div class="workflow-step">
            <div class="workflow-num">3</div>
            <strong>Compare Buyer Offers</strong>
            <p class="muted" style="margin:0.35rem 0 0;">Certified refurbishers and recyclers bid on the listing; sellers pick the best offer.</p>
          </div>
          <div class="workflow-step">
            <div class="workflow-num">4</div>
            <strong>Pickup &amp; Processing</strong>
            <p class="muted" style="margin:0.35rem 0 0;">Payments are reviewed, pickup is confirmed, and refurbishment or recycling is tracked to completion.</p>
          </div>
        </div>
      </section>

      <section class="home-section" id="gallery" style="padding-top:0.5rem;">
        <div class="home-section-header">
          <h2>Inside the E-Waste Recovery Ecosystem</h2>
          <p class="muted">From initial device intake and valuation to certified refurbishment and responsible material recovery.</p>
        </div>
        <div class="gallery-grid">
          <article class="gallery-card">
            <img src="/images/ewaste-sorting.jpg" alt="Sorted laptops, monitors, smartphones, and circuit boards prepared for e-waste inspection" />
            <div class="gallery-card-body">
              <h3>Inspection &amp; Valuation</h3>
              <p>Listed laptops, desktops, smartphones, and components are cataloged with clear condition reports for fair base pricing.</p>
            </div>
          </article>

          <article class="gallery-card">
            <img src="/images/ewaste-refurbish.jpg" alt="Certified technician testing and refurbishing enterprise laptops and hardware in an ESD-safe lab" />
            <div class="gallery-card-body">
              <h3>Certified Refurbishment</h3>
              <p>Verified refurbishers test, repair, and extend the usable life of working or partially working electronics.</p>
            </div>
          </article>

          <article class="gallery-card">
            <img src="/images/ewaste-recycling.jpg" alt="Organized e-waste recycling crates and electric pickup van ready for safe transport" />
            <div class="gallery-card-body">
              <h3>Scheduled Pickup &amp; Recycling</h3>
              <p>Coordinated collection partners and CPCB-certified recyclers ensure safe transport and compliant material recovery.</p>
            </div>
          </article>
        </div>
      </section>

      <footer class="home-footer">
        Electronic Waste Reverse Marketplace (EWRM) v1.0 · Based on SRS v1.0 &amp; Software Architecture Report
      </footer>
    </div>
  `;

  document.getElementById('nav-login-btn').onclick = () => openAuthModal('login');
  document.getElementById('hero-login-btn').onclick = () => openAuthModal('login');
  document.getElementById('nav-register-btn').onclick = () => openAuthModal('register');
  document.getElementById('hero-register-btn').onclick = () => openAuthModal('register');
}
