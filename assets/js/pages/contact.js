/* contact.js — Coordonnées depuis config.js, validation du formulaire.
   La demande part par WhatsApp (ou par e-mail), rédigée d'avance : c'est le
   client qui l'envoie. Une copie reste enregistrée via T.api (local, puis
   Supabase si les clés sont posées). */
(function () {
  'use strict';
  var T = window.AURA;
  var cfg = T.config;
  var form = document.getElementById('contactForm');
  if (!form) return;

  /* ---------- Coordonnées : une seule source, config.js ---------- */
  var set = function (id, text, href) {
    var el = document.getElementById(id);
    if (!el) return;
    if (text != null) el.textContent = text;
    if (href != null) el.setAttribute('href', href);
  };
  set('cAddress', cfg.address);
  set('cHours', cfg.hours);
  set('cPhoneLink', cfg.phoneDisplay, 'https://wa.me/' + cfg.whatsapp);
  set('cMailLink', cfg.email, 'mailto:' + cfg.email);
  if (cfg.coords) {
    var la = cfg.coords[0], lo = cfg.coords[1];
    set('cMapLink', null, 'https://www.openstreetmap.org/?mlat=' + la + '&mlon=' + lo + '#map=15/' + la + '/' + lo);
  }

  /* ---------- Message prérempli (WhatsApp ou e-mail) ----------
     Le site n'a pas de serveur : la demande n'arrive à la boutique que
     lorsque le client l'envoie lui-même depuis WhatsApp ou sa messagerie.
     Le message de confirmation le dit, sans prétendre à un envoi. */
  function text() {
    var f = form.elements;
    var L = ['Bonjour ' + (cfg.brand || '') + ', je souhaite une consultation privée.'];
    if (f.name.value.trim()) L.push('Nom : ' + f.name.value.trim());
    if (f.phone.value.trim()) L.push('Téléphone : ' + f.phone.value.trim());
    if (f.email.value.trim()) L.push('E-mail : ' + f.email.value.trim());
    if (f.date.value) L.push('Date souhaitée : ' + f.date.value);
    if (f.message.value.trim()) L.push('Demande : ' + f.message.value.trim());
    return L.join('\n');
  }
  var mail = document.getElementById('mailBtn');
  function mailHref() {
    return 'mailto:' + cfg.email + '?subject=' + encodeURIComponent('Consultation privée') + '&body=' + encodeURIComponent(text());
  }
  if (mail) {
    if (!cfg.email) mail.remove();
    else {
      mail.href = mailHref();
      form.addEventListener('input', function () { mail.href = mailHref(); });
    }
  }

  /* ---------- Validation ---------- */
  function valid() {
    var f = form.elements;
    var errName = document.getElementById('errName');
    var errEmail = document.getElementById('errEmail');
    var ok = true;
    errName.textContent = ''; errEmail.textContent = '';
    f.name.removeAttribute('aria-invalid'); f.email.removeAttribute('aria-invalid');
    if (!f.name.value.trim()) {
      ok = false;
      f.name.setAttribute('aria-invalid', 'true');
      errName.textContent = 'Votre nom, s\'il vous plaît.';
    }
    /* E-mail facultatif : vérifié seulement s'il est saisi */
    if (f.email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) {
      ok = false;
      f.email.setAttribute('aria-invalid', 'true');
      errEmail.textContent = 'Adresse incomplète : vérifiez le « @ » et le domaine.';
    }
    if (!ok) (f.name.getAttribute('aria-invalid') ? f.name : f.email).focus();
    return ok;
  }
  if (mail) mail.addEventListener('click', function (e) { if (!valid()) e.preventDefault(); });

  /* ---------- Envoi : ouverture de WhatsApp ---------- */
  var msg = document.getElementById('formMsg');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!valid()) return;
    var f = form.elements;
    var link = T.waLink(text());
    var win = null;
    /* Ouverture synchrone (geste de l'utilisateur) pour éviter le blocage des fenêtres */
    try { win = window.open(link, '_blank'); if (win) win.opener = null; } catch (err) { win = null; }
    /* Copie locale de la demande, comme avant (Supabase si configuré) */
    T.api.saveConsultation({
      name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(),
      date: f.date.value, message: f.message.value.trim()
    });
    msg.className = 'form-msg is-ok';
    msg.innerHTML = win
      ? 'Votre demande est prête dans WhatsApp. Envoyez le message pour qu\'il nous parvienne.'
      : 'Votre demande est prête. <a class="link-u" href="' + T.esc(link) + '" rel="noopener" target="_blank">Ouvrez WhatsApp</a> et envoyez le message pour qu\'il nous parvienne.';
  });
})();
