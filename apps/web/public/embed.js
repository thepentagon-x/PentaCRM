/*
 * PentaCRM on your website. See docs/LEAD_CAPTURE.md.
 *
 *   <script src="https://crm.example.com/embed.js" data-pentacrm-form="form_..." defer></script>
 *
 * Remembers which ad or link brought the visitor, draws the form where the script stands, and sends
 * the answers. Without data-pentacrm-form it only remembers, for the other pages of the site.
 *
 * Runs on other people's websites: no dependencies, no global names except PentaCRM, and nothing from
 * a server or an address is ever inserted as HTML.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || window.PentaCRM) {
    if (script && window.PentaCRM) window.PentaCRM.mount(script);
    return;
  }
  var api = new URL(script.src).origin + '/api/v1/public/forms/';
  var DAYS = 90;
  var CLICK_IDS = ['gclid', 'gbraid', 'wbraid'];
  var NAMES = CLICK_IDS.concat(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']);
  var domain = script.getAttribute('data-cookie-domain');
  var waiting = script.hasAttribute('data-wait-for-consent');
  var consent;

  // ── Cookies ──
  function readCookie(name) {
    var found = document.cookie.split('; ').find(function (c) {
      return c.indexOf(name + '=') === 0;
    });
    try {
      return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
    } catch {
      return null;
    }
  }
  function writeCookie(name, value) {
    // First-party and readable by this script only on this site. Not HttpOnly, because a script has to read it.
    document.cookie =
      name +
      '=' +
      encodeURIComponent(value) +
      '; Max-Age=' +
      DAYS * 86400 +
      '; Path=/; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '') +
      (domain ? '; Domain=' + domain : '');
  }
  function readTouch(name) {
    try {
      var value = JSON.parse(readCookie(name));
      return value && typeof value === 'object' ? value : null;
    } catch {
      return null;
    }
  }

  // ── This visit ──
  function currentVisit() {
    var query = new URLSearchParams(location.search);
    var visit = {};
    NAMES.forEach(function (name) {
      var value = query.get(name);
      if (value) visit[name] = value.slice(0, 300);
    });
    var referrer = null;
    try {
      referrer = document.referrer ? new URL(document.referrer) : null;
    } catch {
      // Not an address we can use.
    }
    if (referrer && referrer.hostname !== location.hostname)
      visit.referrer = (referrer.origin + referrer.pathname).slice(0, 300);
    var isNew = Object.keys(visit).length > 0;
    // Without the query: it can hold personal data, and what matters is saved above.
    visit.landing_page = (location.origin + location.pathname).slice(0, 300);
    visit.at = new Date().toISOString();
    return { visit: visit, isNew: isNew };
  }
  var now = currentVisit();
  var first = readTouch('penta_first') || now.visit;
  var last = now.isNew ? now.visit : readTouch('penta_last') || now.visit;
  // The click ID outlives later visits without one, for as long as Google can use it.
  var gclid = now.visit.gclid || readCookie('penta_gclid');

  function remember() {
    if (waiting) return;
    if (!readCookie('penta_first')) writeCookie('penta_first', JSON.stringify(first));
    if (now.isNew || !readCookie('penta_last')) writeCookie('penta_last', JSON.stringify(last));
    if (now.visit.gclid) writeCookie('penta_gclid', now.visit.gclid);
  }
  function lastTouch() {
    var touch = Object.assign({}, last);
    var hasClick = CLICK_IDS.some(function (name) {
      return touch[name];
    });
    if (!hasClick && gclid) touch.gclid = gclid;
    return touch;
  }
  /** Fills hidden inputs such as <input type="hidden" name="gclid"> in the site's own forms. */
  function fillHiddenFields() {
    var touch = lastTouch();
    NAMES.concat(['landing_page', 'referrer']).forEach(function (name) {
      document.querySelectorAll('input[type="hidden"][name="' + name + '"]').forEach(function (input) {
        if (!input.value && touch[name]) input.value = touch[name];
      });
    });
  }

  // ── Sending ──
  function newKey() {
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }
  /** Sends one answer. Use the same key to repeat an attempt that may have arrived. */
  function submit(form, values, key) {
    var body = { submissionKey: key || newKey(), values: values, firstTouch: first, lastTouch: lastTouch() };
    if (values.website_url) body.website_url = values.website_url;
    delete values.website_url;
    if (consent) body.consent = consent;
    return fetch(api + encodeURIComponent(form) + '/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().then(function (answer) {
        if (res.ok) return answer;
        var error = new Error((answer.error && answer.error.message) || 'This could not be sent');
        error.fields = (answer.error && answer.error.details && answer.error.details.fields) || {};
        throw error;
      });
    });
  }

  // ── The form ──
  function element(tag, properties, children) {
    var node = Object.assign(document.createElement(tag), properties);
    (children || []).forEach(function (child) {
      if (child) node.append(child);
    });
    return node;
  }
  function addStyles() {
    if (document.getElementById('pentacrm-style')) return;
    // Low on purpose: the site's own styles win.
    var css =
      ':where(.pentacrm-form){display:grid;gap:1rem;max-width:32rem}' +
      ':where(.pentacrm-form label){display:grid;gap:.25rem}' +
      ':where(.pentacrm-form .pentacrm-check){grid-template-columns:auto 1fr;justify-content:start}' +
      ':where(.pentacrm-form input:not([type=checkbox]),.pentacrm-form textarea,.pentacrm-form select)' +
      '{font:inherit;padding:.5rem .625rem;border:1px solid #767676;border-radius:.375rem;width:100%;box-sizing:border-box}' +
      ':where(.pentacrm-form button){font:inherit;padding:.625rem 1rem;justify-self:start;cursor:pointer}' +
      ':where(.pentacrm-error){color:#b42318}' +
      '.pentacrm-trap{position:absolute!important;left:-9999px!important}';
    document.head.append(element('style', { id: 'pentacrm-style', textContent: css }));
  }
  function draw(definition, form, place) {
    var key = newKey();
    var inputs = {};
    var rows = definition.fields.map(function (field, index) {
      if (field.type === 'hidden') return null;
      var id = 'pentacrm-' + key.slice(0, 6) + '-' + index;
      var tag = field.type === 'textarea' || field.type === 'select' ? field.type : 'input';
      var input = element(tag, { id: id, name: field.key, required: field.required });
      if (tag === 'input') input.type = field.type;
      if (field.placeholder && 'placeholder' in input) input.placeholder = field.placeholder;
      if (field.maxLength && 'maxLength' in input) input.maxLength = field.maxLength;
      if (tag === 'select')
        [''].concat(field.options || []).forEach(function (option) {
          input.append(element('option', { value: option, textContent: option || 'Choose…' }));
        });
      var auto = {
        fullName: 'name',
        email: 'email',
        phone: 'tel',
        company: 'organization',
        jobTitle: 'organization-title',
      };
      if (auto[field.key]) input.setAttribute('autocomplete', auto[field.key]);
      var error = element('span', { id: id + '-error', className: 'pentacrm-error', hidden: true });
      input.setAttribute('aria-describedby', error.id);
      inputs[field.key] = { input: input, error: error, type: field.type };
      var name = element('span', { textContent: field.label + (field.required ? ' *' : '') });
      return field.type === 'checkbox'
        ? element('label', { className: 'pentacrm-check' }, [input, name, error])
        : element('label', {}, [name, input, error]);
    });
    var trap = element('input', { name: 'website_url', tabIndex: -1, autocomplete: 'off' });
    var hiddenTrap = element('div', { className: 'pentacrm-trap' }, [trap]);
    hiddenTrap.setAttribute('aria-hidden', 'true');
    var status = element('p', { className: 'pentacrm-status' });
    status.setAttribute('role', 'status');
    var button = element('button', { type: 'submit', textContent: definition.submitLabel });
    var node = element('form', { className: 'pentacrm-form' }, rows.concat([hiddenTrap, button, status]));

    node.addEventListener('submit', function (event) {
      event.preventDefault();
      if (button.disabled) return;
      var values = { website_url: trap.value };
      Object.keys(inputs).forEach(function (name) {
        var field = inputs[name];
        field.error.hidden = true;
        field.input.removeAttribute('aria-invalid');
        values[name] = field.type === 'checkbox' ? field.input.checked : field.input.value;
      });
      button.disabled = true;
      status.className = 'pentacrm-status';
      status.textContent = '';
      submit(form, values, key).then(
        function (result) {
          node.dispatchEvent(new CustomEvent('pentacrm:sent', { bubbles: true }));
          if (result.redirectUrl && /^https?:/i.test(result.redirectUrl)) location.assign(result.redirectUrl);
          else {
            var done = element('p', { className: 'pentacrm-done', textContent: result.message, tabIndex: -1 });
            done.setAttribute('role', 'status');
            node.replaceWith(done);
            done.focus();
          }
        },
        function (error) {
          button.disabled = false;
          var fields = error.fields || {};
          var firstWrong = null;
          Object.keys(fields).forEach(function (name) {
            var field = inputs[name];
            if (!field) return;
            field.error.textContent = fields[name];
            field.error.hidden = false;
            field.input.setAttribute('aria-invalid', 'true');
            firstWrong = firstWrong || field.input;
          });
          if (firstWrong) firstWrong.focus();
          status.className = 'pentacrm-status pentacrm-error';
          status.textContent = error.fields
            ? error.message
            : 'This could not be sent. Check your connection and try again.';
        },
      );
    });
    place.replaceChildren(node);
  }
  function mount(from) {
    var form = from.getAttribute('data-pentacrm-form');
    if (!form) return;
    var place = element('div', { className: 'pentacrm' });
    var target = from.getAttribute('data-target');
    var parent = target && document.querySelector(target);
    if (parent) parent.append(place);
    else from.after(place);
    fetch(api + encodeURIComponent(form), { credentials: 'omit' })
      .then(function (res) {
        if (!res.ok) throw new Error('The form answered ' + res.status);
        return res.json();
      })
      .then(function (definition) {
        addStyles();
        draw(definition, form, place);
      })
      .catch(function (error) {
        // For whoever builds the site. Visitors see nothing broken.
        console.error(
          'PentaCRM: this form cannot be shown here. Is it published, and is this website on its list?',
          error,
        );
      });
  }

  window.PentaCRM = {
    mount: mount,
    submit: submit,
    /** The attribution that will be sent, for sites with their own forms. */
    attribution: function () {
      return { firstTouch: first, lastTouch: lastTouch() };
    },
    /**
     * What the visitor chose in the site's own consent banner. `storage` allows the cookies; the other
     * two are passed on with the answers. Leave out what was not asked.
     */
    consent: function (choice) {
      if (choice.storage) {
        waiting = false;
        remember();
      }
      consent = {};
      ['adUserData', 'adPersonalization'].forEach(function (name) {
        if (typeof choice[name] === 'boolean') consent[name] = choice[name];
      });
    },
  };
  remember();
  mount(script);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fillHiddenFields);
  else fillHiddenFields();
})();
