/**
 * ============================================================================
 * APP MANAGER v3.5: PUBLICIDAD, AFILIADOS Y CAMPAÑAS (CHOLLOS / PROMOS PROPIAS)
 * ============================================================================
 * Alojado en bitelchux.github.io, pero se ejecuta en el origen de cada web.
 *
 * Flujo (cada paso deja rastro en consola y en AppManager.trace):
 *  1. Siempre: tags de afiliado de Amazon y analíticas.
 *  2. Si la página tiene AdSense → no se ejecuta NADA de publicidad.
 *     Si AdSense aparece más tarde, se retiran nuestros widgets.
 *     Excepción: las webs de NO_ADSENSE_HOSTS se tratan siempre como sin AdSense.
 *  3. utm_source=chuscountry → redirección directa al smartlink.
 *  4. Webs adultas → verificación de edad.
 *  5. País: MOCK_LOCATION / ?mocklocation=XX → caché de sesión → Cloudflare
 *     (/cdn-cgi/trace) → zona horaria. Con el país se calcula el tier (1, 2, 3).
 *  6. Campaña según dominio y país: ver CAMPAIGNS.
 *     Por defecto: España = chollos de Amazon (popup + slider);
 *     resto de países = banner de juegos de juegosboom.com.
 *  7. Después de la campaña: popunder / acciones aleatorias / PopAds,
 *     nunca a la vez que el popup.
 *
 * Cambios v3.5:
 *  - items admite también scripts externos (p. ej. BANNERS.JUEGOSBOOM): entran
 *    en el sorteo junto a las imágenes y vídeos. Ver ejemplo 7b.
 *
 * Cambios v3.4:
 *  - Intersticial: clic en el contenido → va al contenido y nada más.
 *    Cerrarlo (✕, "Seguir leyendo" o clic fuera) → sale el smartlink.
 *    Como mucho un smartlink por página (CONFIG.POPUNDER.AFTER_INTERSTITIAL).
 *  - closeOpen admite forma corta: 'smartlink' | 'content' | 'https://…'
 *  - Intersticiales propios sin JSON: campo "items" en la campaña, con imagen,
 *    vídeo MP4/WebM, YouTube o solo texto. Ver EJEMPLOS encima de CAMPAIGNS.
 *  - popupMs: 0 = el popup no se cierra solo.
 *  - ?am_campaign=ID muestra esa campaña aunque esté desactivada o no toque.
 *  - Corregido: el cierre del banner de juegosboom no se detectaba (linkMatch
 *    tenía la URL del smartlink en vez de la de juegosboom).
 *  - El popunder se abre con noopener: el anunciante ya no puede redirigir la web.
 *
 * Cambios v3.3.1:
 *  - NO_ADSENSE_HOSTS: webs donde nunca se detecta AdSense (infoenbolas.com,
 *    con y sin www). Manda sobre la detección real y sobre ?mockadsense=1.
 *
 * Cambios v3.3:
 *  - window.dontForceGameClick = true en una web → cerrar el intersticial nunca
 *    abre nada (sin definir o false → se aplica closeOpen).
 *    Se comprueba en el momento del clic y manda sobre ?am_closeopen=1.
 *
 * Cambios v3.2:
 *  - closeOpen por campaña: probabilidad (0-1) por tier de país de abrir el
 *    contenido cuando el usuario cierra el popup / banner. null = nunca.
 *  - Funciona también con el banner de un script externo (juegosboom).
 *  - Chollos de Amazon: ya no se fuerza el clic al cerrar.
 *
 * Cambios v3.1:
 *  - TTL a 0 = el popup, el slider y el popunder salen en todas las páginas.
 *  - popupMs por campaña: duración del popup en pantalla.
 *
 * Depurar desde la consola del navegador:
 *   AppManager.report()   → tabla con todas las decisiones tomadas
 *   AppManager.state      → país, tier, campaña, motivo de AdSense, acciones…
 *   AppManager.reset()    → borra las marcas guardadas (popup visto, popunder…)
 *
 * Parámetros de URL para pruebas (no hace falta tocar el código):
 *   ?mocklocation=US   simula el país (se mantiene en toda la sesión de la pestaña)
 *   ?mockadsense=1|0   simula que la página tiene / no tiene AdSense (ídem)
 *   ?mocklocation=off  quita la simulación (igual con mockadsense=off)
 *   ?am_closeopen=1|0  fuerza que al cerrar se abra siempre (1) o nunca (0)
 *   ?am_campaign=ID    fuerza una campaña (ignora enabled, webs y países); off la quita
 *   ?am_debug=1        logs detallados
 *   ?am_reset=1        borra las marcas guardadas antes de empezar
 */
(() => {
  'use strict';

  // Evita doble ejecución si el script se incluye dos veces
  if (window.__appManagerLoaded) return;
  window.__appManagerLoaded = true;

  const VERSION = '3.5';

  /* ==========================================================================
   * 1. AJUSTES DE PRUEBA
   * ======================================================================== */

  /** País simulado: 'ES', 'US', 'MX'… null = país real del visitante */
  const MOCK_LOCATION = null;

  /** true = simula AdSense, false = ignora el AdSense real, null = detección real */
  const MOCK_ADSENSE = null;

  /**
   * Webs donde SIEMPRE se considera que no hay AdSense (equivale a MOCK_ADSENSE = false).
   * Coincidencia exacta sin "www.": cubre dominio.com y www.dominio.com, no subdominios.
   * Manda sobre ?mockadsense=1.
   */
  const NO_ADSENSE_HOSTS = ['infoenbolas.com'];

  /** Smartlinks. ON_CLOSE = el que sale al cerrar el intersticial (null = el de la web) */
  const SMARTLINK = {
    MAINSTREAM: 'https://auctionr.org/4/ca6fe018d69873f98382f717bc646ca6',
    ADULT:      'https://asiafilm.org/4/2a577d04945a51bdd71e8814391cec3d',
    ON_CLOSE:   'https://full-measure.org/4/9ef92510fa9253ed1107eadd867ba285'
  };

  /** Logs detallados (también con ?am_debug=1) */
  const DEBUG_MODE = false;

  /* ==========================================================================
   * 2. CONFIGURACIÓN POR WEB
   * Clave sin "www.": cubre la web con y sin www y sus subdominios.
   * ======================================================================== */
  const DEFAULTS = {
    adult: false,                // verificación de edad + smartlink adulto
    amazonTag: 'otrosafiliados-21',
    spainMode: 'campaign',       // España: 'campaign' (popup + slider) | 'sticky' (botón Amazon) | 'none'
    campaigns: true,             // false = esta web nunca muestra campañas (popup/slider)
    popunder: true,              // smartlink popunder fuera de España
    popAds: false,               // PopAds + Adsterra fuera de España
    actionsInSpain: false,       // acciones aleatorias (popunder) también en España
    analytics: true
  };

  const SITES = {
    'acelstore.es':        { amazonTag: 'iphonesreacondicionados-21' },
    'tusarten.es':         { amazonTag: 'tusarten-21' },
    'eleglide.es':         { amazonTag: 'elecbici-21', spainMode: 'sticky' },
    'kloner.es':           { amazonTag: 'portatiles0b-21' },
    'tugrifodecocina.es':  { amazonTag: 'grifosfregadero-21' },
    'dedrones.es':         { amazonTag: 'dedronesjulk-21' },
    'docentestic.es':      { popunder: false },

    // Webs adultas
    'videorojo.com':              { adult: true, actionsInSpain: true },
    'pornleaks.es':               { adult: true, actionsInSpain: true },
    'videos.infoenbolas.com':     { adult: true, actionsInSpain: true },
    'relatosgay.infoenbolas.com': { adult: true, actionsInSpain: true },
    'pornogayargentino.com':      { adult: true, actionsInSpain: true },
    'cuentocorto.es':             { adult: true, actionsInSpain: true },
    'telegramporno.es':           { adult: true, actionsInSpain: true },
    'multicomix.com':             { adult: true, actionsInSpain: true },
    'giantesscomic.com':          { adult: true, actionsInSpain: true },
    'bragasexy.es':               { adult: true, actionsInSpain: true },
    '300incestos.com':            { adult: true, actionsInSpain: true },
    'bumboobs.net':               { adult: true, actionsInSpain: true },
    'camporno.es':                { adult: true, actionsInSpain: true },
    'infoenbolas.com':            { adult: true, popAds: true, analytics: false, actionsInSpain: true }
  };

  /* ==========================================================================
   * 3. TIERS DE PAÍS
   * Se usan para la probabilidad de closeOpen. Los países que no estén en
   * tier1 ni tier2 son tier3. Sin país detectado = 'unknown'.
   * ======================================================================== */
  const COUNTRY_TIERS = {
    tier1: ['US', 'CA', 'GB', 'AU', 'NZ', 'IE', 'DE', 'FR', 'NL', 'BE', 'LU', 'AT', 'CH',
            'SE', 'NO', 'DK', 'FI', 'IS'],
    tier2: ['ES', 'IT', 'PT', 'JP', 'KR', 'SG', 'HK', 'TW', 'IL', 'AE', 'SA', 'QA', 'KW',
            'BH', 'OM', 'PL', 'CZ', 'SK', 'SI', 'EE', 'LV', 'LT', 'GR', 'CY', 'MT', 'HR',
            'HU', 'CL', 'UY', 'PR']
    // tier3: el resto (MX, AR, CO, PE, EC, VE, BR, IN…)
  };

  /* ==========================================================================
   * 4. CAMPAÑAS
   * Se usa la PRIMERA campaña activa que encaje con la web y el país.
   * Pon las específicas (por dominio o país) antes que las generales: la
   * última, sin filtros, es la que se usa para todo lo demás.
   *
   * Hay tres tipos (pon uno de estos campos):
   *   items    lista escrita aquí mismo → popup + slider propios (lo más fácil)
   *   feed     lo mismo, pero la lista se descarga de un JSON
   *   script   script externo que pinta su propio banner (juegosboom.com)
   *
   * Campos de una campaña (todos opcionales salvo id y items / feed / script):
   *   id              nombre único
   *   enabled         false = desactivada
   *   sites           ['midominio.es', …]   solo en estas webs (y subdominios)
   *   excludeSites    ['otro.es', …]        nunca en estas
   *   countries       ['ES', 'MX', …]       solo visitantes de estos países
   *   excludeCountries
   *   label           etiqueta del popup ("Amazon", "Publicidad"…); '' = sin etiqueta
   *   cta             texto del botón del slider
   *   popupCta        texto del botón del popup (por defecto = cta)
   *   rel             rel de los enlaces
   *   accent          color principal, en formato '#rrggbb'
   *   popup           false = solo slider
   *   slider          false = solo popup
   *   popupMs         ms que el popup se queda en pantalla. 0 = no se cierra solo.
   *                   null = POPUP_AUTOCLOSE_MS
   *   holdMs          solo con script: ms mínimos antes de activar popunder/PopAds
   *   closeOpen       qué se abre cuando el visitante CIERRA el intersticial:
   *                     null            nada
   *                     'smartlink'     SMARTLINK.ON_CLOSE, siempre
   *                     'content'       el contenido anunciado, siempre
   *                     'https://…'     esa URL, siempre
   *                     { open: 'smartlink', tier1: 1, tier2: 0.5, tier3: 0.2, unknown: 0 }
   *                                     lo mismo con probabilidad (0 a 1) por tier
   *                   Si se cierra solo (popupMs) o con Escape no se abre nada: el
   *                   navegador lo bloquearía. En ese caso el smartlink sale en el
   *                   siguiente clic en la página, si la web tiene popunder.
   *                   window.dontForceGameClick = true lo desactiva en una web.
   *   banner          solo con script: selectores para reconocer el banner externo
   *     root            contenedor del banner
   *     close           botones que cierran el intersticial
   *     backdrop        fondo oscuro: un clic justo en él también es cerrar
   *     open            existe mientras el intersticial está en pantalla
   *     Sin "banner" se detecta solo: contenedor fijo con botón ✕ / "Cerrar".
   *
   * Campos de cada elemento (en items o en el JSON):
   *   url          OBLIGATORIO. Destino al pinchar ('https://…' o '/pagina')
   *   image        imagen
   *   video        vídeo .mp4 o .webm (arranca solo, sin sonido y en bucle)
   *   poster       con video: imagen mientras carga; también es la del slider
   *   controls     con video: true = controles y sonido. Entonces pinchar el vídeo
   *                lo maneja y al contenido se va con el texto o el botón
   *   youtube      enlace de YouTube (normal, youtu.be o Shorts) o su ID. El vídeo
   *                se maneja con sus controles; al contenido se va con texto o botón
   *   vertical     true = formato 9:16 (Shorts se detecta solo)
   *   title, description, price, badge, cta     textos, todos opcionales
   *   script       (solo en items, sin url) script externo con su propio banner. Si
   *                sale elegido, se muestra él en lugar del popup y el slider.
   *                Admite también holdMs, banner y weight (peso en el sorteo; los
   *                demás elementos pesan 1). Atajo: BANNERS.JUEGOSBOOM
   * Hace falta image, video, youtube o title (en un JSON, title no basta solo).
   * También se acepta el feed de producto de Awin (product_name, aw_deep_link…).
   * ======================================================================== */
  const FEEDS = {
    CHOLLOS_ES: 'https://pbnstats.promocionesycolecciones.com/chollometro/json.php'
  };

  /** Banners externos listos para usar en una campaña o dentro de items */
  const BANNERS = {
    JUEGOSBOOM: {
      script: 'https://juegosboom.com/bannergames/juegoaleatorio.js?lang=es',
      holdMs: 8000,
      banner: {
        root: '[data-juegoaleatorio]',
        close: '[data-a="close"]',   // ✕ y "Seguir leyendo" (no la ✕ de la barra inferior)
        backdrop: '.ov',
        open: '.ov.on'
      }
    }
  };

  const CAMPAIGN_DEFAULTS = {
    enabled: true,
    label: '',
    cta: 'Ver más',
    popupCta: null,
    rel: 'noopener',
    accent: '#2563eb',
    popup: true,
    slider: true,
    holdMs: 8000,
    popupMs: null,     // null = CONFIG.CAMPAIGN.POPUP_AUTOCLOSE_MS; 0 = no se cierra solo
    closeOpen: null    // null = cerrar no abre nada
  };

  /* --------------------------------------------------------------------------
   * EJEMPLOS
   * Copia uno dentro de CAMPAIGNS, ENCIMA de las que ya hay, y cambia las URLs.
   * Para verlo sin esperar a que toque: tuweb.com/?am_campaign=ID
   * --------------------------------------------------------------------------

    // 1. IMAGEN + TEXTO + ENLACE. Al cerrar, smartlink.
    {
      id: 'ej-imagen',
      items: [{
        image: 'https://midominio.com/promo.jpg',
        title: 'Título del anuncio',
        description: 'Una frase que explique la oferta',
        url: 'https://destino.com/'
      }],
      cta: 'Ver más',
      slider: false,
      popupMs: 0,
      closeOpen: 'smartlink'
    },

    // 2. SOLO IMAGEN (creatividad ya diseñada, sin textos ni botón)
    {
      id: 'ej-solo-imagen',
      items: [{ image: 'https://midominio.com/creatividad.jpg', url: 'https://destino.com/' }],
      slider: false,
      popupMs: 0,
      closeOpen: 'smartlink'
    },

    // 3. VÍDEO MP4 + TEXTO + ENLACE (sin sonido, en bucle; pinchar el vídeo lleva al enlace)
    {
      id: 'ej-video',
      items: [{
        video: 'https://midominio.com/promo.mp4',
        poster: 'https://midominio.com/promo.jpg',   // opcional
        title: 'Título del anuncio',
        description: 'Texto debajo del vídeo',
        url: 'https://destino.com/',
        cta: 'Jugar ahora'
      }],
      slider: false,
      popupMs: 0,
      closeOpen: 'smartlink'
    },

    // 4. VÍDEO VERTICAL (tipo TikTok) CON CONTROLES Y SONIDO
    {
      id: 'ej-video-vertical',
      items: [{
        video: 'https://midominio.com/tiktok.mp4',
        vertical: true,
        controls: true,
        title: 'Título del anuncio',
        url: 'https://destino.com/'
      }],
      slider: false,
      popupMs: 0,
      closeOpen: 'smartlink'
    },

    // 5. YOUTUBE O SHORTS + TEXTO + ENLACE
    {
      id: 'ej-youtube',
      items: [{
        youtube: 'https://www.youtube.com/watch?v=XXXXXXXXXXX',   // o /shorts/… o youtu.be/…
        title: 'Título del anuncio',
        url: 'https://destino.com/'
      }],
      slider: false,
      popupMs: 0,
      closeOpen: 'smartlink'
    },

    // 6. SOLO TEXTO
    {
      id: 'ej-texto',
      items: [{ title: 'Únete al canal de Telegram', description: 'Avisos cada día', url: 'https://t.me/micanal' }],
      cta: 'Unirme',
      slider: false,
      closeOpen: 'smartlink'
    },

    // 7. VARIOS ANUNCIOS: el popup enseña uno al azar y el slider va rotando
    {
      id: 'ej-varios',
      label: 'Publicidad',
      cta: 'Visitar',
      accent: '#16a34a',
      items: [
        { image: 'https://midominio.com/a.jpg', title: 'Anuncio A', url: 'https://a.com/' },
        { video: 'https://midominio.com/b.mp4', poster: 'https://midominio.com/b.jpg', title: 'Anuncio B', url: 'https://b.com/' },
        { image: 'https://midominio.com/c.jpg', title: 'Anuncio C', price: '19,99', badge: '-50 %', cta: 'Comprar', url: 'https://c.com/' }
      ],
      popupMs: 15000,          // se cierra solo a los 15 s
      closeOpen: 'smartlink'
    },

    // 7b. ANUNCIOS PROPIOS Y BANNER DE JUEGOS AL AZAR
    //     Sale uno en cada página. Aquí, 1 de cada 3 veces el banner de juegos.
    {
      id: 'ej-varios-juegos',
      items: [
        { image: 'https://midominio.com/a.jpg', title: 'Anuncio A', url: 'https://a.com/' },
        { image: 'https://midominio.com/c.jpg', title: 'Anuncio C', url: 'https://c.com/' },
        BANNERS.JUEGOSBOOM
        // { ...BANNERS.JUEGOSBOOM, weight: 2 }              → sale el doble (2 de cada 4)
        // { script: 'https://otraweb.com/banner.js' }       → cualquier otro script
      ],
      popupMs: 15000
      // sin closeOpen: cerrar solo cierra
    },

    // 8. SOLO SLIDER, sin popup
    {
      id: 'ej-solo-slider',
      popup: false,
      items: [{ image: 'https://midominio.com/a.jpg', title: 'Anuncio A', url: 'https://a.com/' }]
    },

    // 9. SOLO EN ALGUNAS WEBS Y PAÍSES
    {
      id: 'ej-segmentada',
      sites: ['scrabblemania.es', 'calculatunota.es'],   // o excludeSites: […]
      countries: ['MX', 'AR', 'CO', 'CL', 'PE'],         // o excludeCountries: […]
      items: [{ image: 'https://midominio.com/a.jpg', title: 'Anuncio A', url: 'https://a.com/' }],
      closeOpen: 'smartlink'
    },

    // 10. LISTA EN UN JSON EXTERNO (cambias los anuncios sin tocar este script)
    //     El JSON: [ { "image": "…", "title": "…", "url": "…" }, { "video": "…", "url": "…" } ]
    //     Su servidor tiene que permitir CORS (Access-Control-Allow-Origin: *)
    {
      id: 'ej-json',
      feed: 'https://midominio.com/promos.json',
      closeOpen: 'smartlink'
    },

    // 11. SCRIPT EXTERNO con su propio banner
    {
      id: 'ej-script',
      script: 'https://otraweb.com/banner.js',
      holdMs: 8000,
      closeOpen: 'smartlink'
      // banner: { root: '#su-banner', close: '.su-boton-cerrar' }   // si no detecta el cierre
    },

    // 12. OPCIONES DE closeOpen (valen para cualquier campaña)
    closeOpen: null,                      // cerrar solo cierra
    closeOpen: 'smartlink',               // siempre el smartlink
    closeOpen: 'content',                 // siempre el contenido anunciado
    closeOpen: 'https://otro-link.com/',  // siempre esta URL
    closeOpen: { open: 'smartlink', tier1: 1, tier2: 0.8, tier3: 0.5, unknown: 0.5 },

   * ------------------------------------------------------------------------ */

  const CAMPAIGNS = [
    // España: chollos de Amazon en todas las webs (sin clic forzado al cerrar)
    {
      id: 'chollos-es',
      countries: ['ESXxx'],
      feed: FEEDS.CHOLLOS_ES,
      label: 'Amazon',
      cta: 'Ver oferta',
      popupCta: 'Ver oferta en Amazon',
      rel: 'nofollow sponsored noopener',
      accent: '#ff9900',
      popupMs: 15000,   // 15 s en pantalla
      closeOpen: null   // cerrar solo cierra (políticas de Amazon Afiliados / Awin)
    },

    // Por defecto (todos los países y todas las webs): banner de juegos de juegosboom.com
    {
      id: 'juegosboom',
      ...BANNERS.JUEGOSBOOM,
      closeOpen: 'smartlink'   // cerrar abre SMARTLINK.ON_CLOSE; pinchar el juego va al juego
    },
    {
      id: 'juegosboom-spain',
      countries: ['ES'],
      ...BANNERS.JUEGOSBOOM,
      closeOpen: 'https://tevagustarmercadillo.es'   // cerrar abre SMARTLINK.ON_CLOSE; pinchar el juego va al juego
    }
  ];

  /* ==========================================================================
   * 5. CONFIGURACIÓN GENERAL
   * ======================================================================== */
  const HOUR = 3600 * 1000;

  const CONFIG = {
    AMAZON: {
      PROTECTED_TAGS: ['pyc03-21']    // enlaces con estos tags no se tocan
    },

    AGE: {
      KEY: 'am_age_ok',
      LEGACY_KEY: 'age_18_confirmed', // clave de la v1, para no volver a preguntar
      EXIT_URL: 'https://www.google.com'
    },

    GEO: {
      TRACE_URL: '/cdn-cgi/trace',    // Cloudflare, mismo origen que la web
      CACHE_KEY: 'am_country',        // sessionStorage
      TIMEOUT_MS: 4000,
      SPAIN_TIMEZONES: ['Europe/Madrid', 'Atlantic/Canary', 'Africa/Ceuta']
    },

    CAMPAIGN: {
      ROTATION_MS: 8000,              // cada cuánto cambia el slider
      POPUP_AUTOCLOSE_MS: 6000,       // duración por defecto del popup (cada campaña puede usar popupMs)
      POPUP_TTL_MS: 0,                // 0 = el popup sale en todas las páginas; p. ej. 12 * HOUR
      SLIDER_CLOSED_TTL_MS: 0,        // 0 = el slider vuelve a salir aunque lo cierre; p. ej. 2 * HOUR
      FETCH_TIMEOUT_MS: 8000,
      IMAGE_TIMEOUT_MS: 8000,
      MAX_IMAGE_ATTEMPTS: 5           // elementos a probar si falla la imagen
    },

    POPUNDER: {
      KEY: 'am_popunder',
      TTL_MS: 0,                      // 0 = popunder en cada página (primer clic); p. ej. 12 * HOUR
      AFTER_INTERSTITIAL: false,      // false = si ya fue al contenido o ya salió el smartlink al
                                      // cerrar, no hay otro popunder en esa página. true = sí lo hay
      ADSTERRA_POPUNDERS: ['https://sufae.com/1/a4e7557f2067c4c0f922d9747a61a17f'],
      ADSTERRA_SOCIAL: 'https://carwheelcn.com/14/e8e9237d7e6c9674010946d09842f465'
    },

    ANALYTICS_URL: 'https://bitelchux.github.io/beebomstats.js'
  };

  /* ==========================================================================
   * 6. ACCIONES ALEATORIAS
   * Se ejecutan fuera de España (o en España en webs con actionsInSpain), siempre
   * después de la campaña. Se elige una al azar según su peso; si no aplica,
   * se prueba otra. Peso 0 = desactivada.
   * Las funciones están más abajo, en ACTION_FNS.
   * ======================================================================== */
  const ACTION_WEIGHTS = {
    smartlink: 1      // popunder del smartlink en el primer clic
  };

  /* ==========================================================================
   * TRAZA Y LOGS
   * Todo lo que se decide queda en AppManager.trace (aunque DEBUG esté apagado).
   * ======================================================================== */
  const QUERY = new URLSearchParams(window.location.search);
  const DEBUG = DEBUG_MODE || QUERY.has('am_debug');
  const T0 = performance.now();
  const trace = [];

  const LEVELS = {
    debug: { icon: '🔹', fn: console.debug },
    info:  { icon: 'ℹ️', fn: console.log },
    step:  { icon: '▶️', fn: console.log },
    warn:  { icon: '⚠️', fn: console.warn },
    error: { icon: '❌', fn: console.error }
  };

  function writeLog(level, area, msg, data) {
    const entry = { ms: Math.round(performance.now() - T0), level, area, msg };
    if (data !== undefined) entry.data = data;
    trace.push(entry);
    if (level === 'debug' && !DEBUG) return;

    const { icon, fn } = LEVELS[level];
    const args = [`%c[AppManager]%c ${icon} [${area}] ${msg}`, 'color:#ff9900;font-weight:bold', ''];
    if (data !== undefined) args.push(data);
    fn.apply(console, args);
  }

  /** Logger con área: const log = createLog('geo'); log.info('...') */
  const createLog = (area) => ({
    debug: (msg, data) => writeLog('debug', area, msg, data),
    info:  (msg, data) => writeLog('info',  area, msg, data),
    step:  (msg, data) => writeLog('step',  area, msg, data),
    warn:  (msg, data) => writeLog('warn',  area, msg, data),
    error: (msg, data) => writeLog('error', area, msg, data)
  });

  /* ==========================================================================
   * UTILIDADES
   * ======================================================================== */
  const HOST = window.location.hostname.toLowerCase();
  const BARE_HOST = HOST.replace(/^www\./, '');

  /** ¿Esta web está forzada a "sin AdSense"? (exacto, con o sin www) */
  const FORCE_NO_ADSENSE = NO_ADSENSE_HOSTS
    .map(d => d.toLowerCase().replace(/^www\./, ''))
    .includes(BARE_HOST);

  /** ¿El host actual es alguno de estos dominios o un subdominio suyo? */
  const hostMatches = (domains) => domains.some(d => {
    const bare = d.toLowerCase().replace(/^www\./, '');
    return BARE_HOST === bare || BARE_HOST.endsWith('.' + bare);
  });

  /** Mezcla DEFAULTS con la entrada de SITES (exacta o del dominio padre) */
  function resolveSite() {
    const key = SITES[BARE_HOST] ? BARE_HOST : Object.keys(SITES).find(d => BARE_HOST.endsWith('.' + d));
    const cfg = { ...DEFAULTS, ...(key ? SITES[key] : {}) };
    if (cfg.spainMode === 'offers') cfg.spainMode = 'campaign'; // nombre de la v2
    return Object.freeze({ host: BARE_HOST, configKey: key || null, ...cfg });
  }

  const site = resolveSite();

  /** Estado visible en AppManager.state */
  const state = {
    version: VERSION,
    host: BARE_HOST,
    siteConfig: site.configKey,
    mock: { location: null, adsense: null, closeOpen: null, campaign: null },
    forceNoAdsense: FORCE_NO_ADSENSE, // true = web en NO_ADSENSE_HOSTS
    country: null,
    countrySource: null,
    tier: null,            // 'tier1' | 'tier2' | 'tier3' | 'unknown'
    adsense: null,         // motivo por el que se detectó AdSense, o null
    stopped: false,        // true = se ha parado toda la publicidad
    campaign: null,
    campaignResult: null,
    interstitial: null,    // 'contenido' | 'cierre' (qué hizo el visitante con él)
    popunderDone: false,   // true = no se abre (otro) popunder en esta página
    closeOpens: [],        // decisiones de "abrir al cerrar"
    actions: []
  };

  const smartlinkUrl = () => (site.adult ? SMARTLINK.ADULT : SMARTLINK.MAINSTREAM);

  const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const scriptLog = createLog('script');
  const loadScript = (src, attrs = {}) => {
    scriptLog.info(`Cargando ${src}`);
    const script = document.createElement('script');
    script.src = src;
    script.setAttribute('data-cfasync', 'false');
    Object.entries(attrs).forEach(([k, v]) => script.setAttribute(k, v));
    document.head.appendChild(script);
    return script;
  };

  /** Inyecta un bloque CSS una sola vez */
  const injectStyle = (id, css) => {
    if (document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
  };

  /**
   * Nuestros elementos llevan data-am-ui:
   *   "ad"   → publicidad (se retira si aparece AdSense)
   *   "gate" → verificación de edad
   */
  const isOwnUi = (el) => !!el?.closest?.('[data-am-ui]');

  const openInNewTab = (url) => window.open(url, '_blank', 'noopener');

  /** Ventana emergente. noopener: la página abierta no puede redirigir la nuestra */
  const openPopup = (url) => window.open(url, '_blank', 'noopener,width=1024,height=768,resizable=1,toolbar=1,location=1,menubar=1,status=1,scrollbars=1');

  /**
   * Almacenamiento con caducidad opcional.
   * localStorage por defecto, sessionStorage con { session: true }.
   * Nunca lanza: en modo privado o con almacenamiento bloqueado devuelve null.
   */
  const store = {
    _area(session) {
      try { return session ? window.sessionStorage : window.localStorage; } catch { return null; }
    },
    get(key, { session = false } = {}) {
      try {
        const raw = this._area(session)?.getItem(key);
        if (raw == null) return null;
        const entry = JSON.parse(raw);
        // Valores antiguos sin envoltorio { v, exp }: se devuelven tal cual
        if (!entry || typeof entry !== 'object' || !('v' in entry)) return entry;
        if (entry.exp && Date.now() > entry.exp) {
          this.remove(key, { session });
          return null;
        }
        return entry.v;
      } catch {
        return null;
      }
    },
    set(key, value, { ttl = 0, session = false } = {}) {
      try {
        this._area(session)?.setItem(key, JSON.stringify({ v: value, exp: ttl ? Date.now() + ttl : 0 }));
      } catch { /* sin almacenamiento */ }
    },
    remove(key, { session = false } = {}) {
      try { this._area(session)?.removeItem(key); } catch { /* sin almacenamiento */ }
    }
  };

  /**
   * Cookies en el dominio raíz (".infoenbolas.com"), compartidas entre www,
   * sin www y subdominios. Hacen de respaldo de localStorage.
   */
  const ROOT_DOMAIN = BARE_HOST.split('.').slice(-2).join('.');

  const cookies = {
    has(name) {
      return document.cookie.split(';').some(c => c.trim().startsWith(name + '='));
    },
    set(name, value, ttlMs) {
      const domain = ROOT_DOMAIN.includes('.') ? `; domain=.${ROOT_DOMAIN}` : '';
      document.cookie = `${name}=${encodeURIComponent(value)}; max-age=${Math.round(ttlMs / 1000)}; path=/${domain}; SameSite=Lax`;
    },
    remove(name) {
      this.set(name, '', 0);
    }
  };

  /** Marca con caducidad guardada en localStorage y en cookie */
  const flag = {
    get: (key) => store.get(key) === true || cookies.has(key),
    set: (key, ttl) => {
      // TTL 0 = no recordar nada (si no, store.set la guardaría sin caducidad)
      if (!(ttl > 0)) return;
      store.set(key, true, { ttl });
      cookies.set(key, '1', ttl);
    },
    remove: (key) => {
      store.remove(key);
      cookies.remove(key);
    }
  };

  /** fetch con timeout */
  const fetchWithTimeout = async (url, options = {}, timeoutMs = 8000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  const fetchJson = async (url, timeoutMs) => {
    const res = await fetchWithTimeout(url, {}, timeoutMs);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

  /** Resuelve cuando la imagen está descargada (queda en caché del navegador) */
  const preloadImage = (src, timeoutMs) => new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('Timeout de imagen')), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(src); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('Error cargando imagen')); };
    img.src = src;
  });

  /** Resuelve cuando el vídeo tiene ya el primer fotograma */
  const preloadVideo = (src, timeoutMs) => new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const timer = setTimeout(() => done(new Error('Timeout de vídeo')), timeoutMs);
    const done = (err) => {
      clearTimeout(timer);
      video.onloadeddata = video.onerror = null;
      video.removeAttribute('src'); // corta esta descarga; el popup crea su propio <video>
      video.load();
      if (err) reject(err); else resolve(src);
    };
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.onloadeddata = () => done();
    // En iOS (ahorro de datos) no hay datos hasta reproducir: bastan los metadatos
    video.onloadedmetadata = () => setTimeout(() => { if (video.onloadeddata) done(); }, 1500);
    video.onerror = () => done(new Error('Error cargando vídeo'));
    video.src = src;
  });

  /* ==========================================================================
   * TIER Y "ABRIR AL CERRAR"
   * ======================================================================== */
  function countryTier(country) {
    if (!country) return 'unknown';
    if (COUNTRY_TIERS.tier1.includes(country)) return 'tier1';
    if (COUNTRY_TIERS.tier2.includes(country)) return 'tier2';
    return 'tier3';
  }

  /** closeOpen en forma corta ('smartlink', 'content' o URL) → objeto con probabilidad 1 */
  function normalizeCloseOpen(value) {
    if (!value) return null;
    if (typeof value === 'string') return { open: value, tier1: 1, tier2: 1, tier3: 1, unknown: 1 };
    return { open: 'content', ...value };
  }

  /** Qué hacer cuando el visitante interactúa con el intersticial (propio o externo) */
  const interstitial = {
    /** Fue al contenido: no se abre nada más */
    contentClicked(campaign, log) {
      state.interstitial = 'contenido';
      if (campaign.closeOpen && !CONFIG.POPUNDER.AFTER_INTERSTITIAL) state.popunderDone = true;
      log.info('Clic en el contenido del intersticial.');
    },

    /**
     * Lo ha cerrado con un clic: abre lo que diga closeOpen.
     * Hay que llamarlo dentro del propio clic o el navegador bloquea la ventana.
     */
    closed(campaign, contentUrl, log) {
      state.interstitial = 'cierre';
      const cfg = campaign.closeOpen;
      if (!cfg) return;

      const tier = state.tier || 'unknown';
      if (window.dontForceGameClick === true) {
        state.closeOpens.push({ campaign: campaign.id, tier, opened: false, reason: 'dontForceGameClick' });
        return log.info('window.dontForceGameClick = true → no se abre nada al cerrar.');
      }

      let p = Math.min(1, Math.max(0, Number(cfg[tier]) || 0));
      if (state.mock.closeOpen !== null) p = state.mock.closeOpen ? 1 : 0;
      const open = Math.random() < p;
      state.closeOpens.push({ campaign: campaign.id, tier, probability: p, opened: open });
      log.info(`Al cerrar (${tier}, probabilidad ${Math.round(p * 100)} %): ${open ? 'se abre ' + cfg.open : 'no se abre nada'}`);
      if (!open) return;

      if (cfg.open === 'content') {
        if (!contentUrl) return log.warn('No se encontró la URL del contenido.');
        openInNewTab(contentUrl);
      } else {
        openPopup(cfg.open === 'smartlink' ? (SMARTLINK.ON_CLOSE || smartlinkUrl()) : cfg.open);
        const ttl = CONFIG.POPUNDER.TTL_MS;
        if (ttl > 0) store.set(CONFIG.POPUNDER.KEY, true, { ttl });
      }
      if (!CONFIG.POPUNDER.AFTER_INTERSTITIAL) state.popunderDone = true;
    }
  };

  /* ==========================================================================
   * ADSENSE
   * Si la página tiene AdSense no se inyecta ninguna publicidad nuestra.
   * Señales que deja AdSense (cualquiera vale):
   *   window.adsbygoogle      la crea la página al hacer (adsbygoogle = …).push()
   *                           y también el propio adsbygoogle.js al cargar
   *   window.google_ad_client anuncios con el código antiguo
   *   window.conadsense       variable propia de tus webs
   *   <script src="…pagead2.googlesyndication.com…">, <ins class="adsbygoogle">,
   *   <meta name="google-adsense-account">, iframes aswift_*
   * Si aparece más tarde (carga diferida), se retiran nuestros widgets.
   * Las webs de NO_ADSENSE_HOSTS nunca dan positivo (mock.adsense = false).
   * ======================================================================== */
  const ADSENSE_SELECTOR = [
    'script[src*="pagead2.googlesyndication.com"]',
    'script[src*="adsbygoogle"]',
    'ins.adsbygoogle',
    'meta[name="google-adsense-account"]',
    'iframe[id^="aswift_"]'
  ].join(', ');

  const adsense = {
    log: createLog('adsense'),
    observer: null,

    /** Motivo de la detección (texto) o null si no hay AdSense */
    detect() {
      const mock = state.mock.adsense;
      if (mock === true) return 'simulado (MOCK_ADSENSE)';
      if (mock === false) return null;

      if (window.conadsense !== undefined) return 'window.conadsense';
      if (window.adsbygoogle !== undefined) return 'window.adsbygoogle';
      if (window.google_ad_client !== undefined) return 'window.google_ad_client';
      const el = document.querySelector(ADSENSE_SELECTOR);
      return el ? `elemento <${el.tagName.toLowerCase()}> de AdSense` : null;
    },

    /** Para toda la publicidad y retira lo que ya se haya pintado */
    stop(reason) {
      if (state.stopped) return;
      state.stopped = true;
      state.adsense = reason;
      const widgets = document.querySelectorAll('[data-am-ui="ad"]');
      widgets.forEach(el => el.remove());
      this.log.warn(`AdSense detectado (${reason}). Publicidad parada${widgets.length ? `, ${widgets.length} widgets retirados` : ''}.`);
      this.observer?.disconnect();
    },

    /** Vigila si AdSense se añade después de empezar */
    watchLate() {
      if (state.mock.adsense === false) return;
      const isAdSenseNode = (n) => n.nodeType === 1 && (n.matches(ADSENSE_SELECTOR) || !!n.querySelector?.(ADSENSE_SELECTOR));

      this.observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (isAdSenseNode(node)) return this.stop('cargado después del inicio');
          }
        }
      });
      this.observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  };

  /** true si hay que cortar (AdSense apareció). Se llama antes de pintar cualquier cosa. */
  const isStopped = () => {
    if (state.stopped) return true;
    const reason = adsense.detect();
    if (reason) adsense.stop(reason);
    return state.stopped;
  };

  /* ==========================================================================
   * AFILIADOS AMAZON
   * Etiqueta los enlaces a amazon.es al cargar y también los que se añadan
   * después. Los enlaces de nuestros widgets no se tocan.
   * ======================================================================== */
  const affiliate = {
    log: createLog('amazon'),
    isAmazonEs: (hostname) => hostname === 'amazon.es' || hostname.endsWith('.amazon.es'),

    tagLink(link) {
      if (isOwnUi(link)) return false;
      let url;
      try { url = new URL(link.href); } catch { return false; }
      if (!this.isAmazonEs(url.hostname)) return false;

      const current = url.searchParams.get('tag');
      if (current === site.amazonTag || CONFIG.AMAZON.PROTECTED_TAGS.includes(current)) return false;

      url.searchParams.set('tag', site.amazonTag);
      link.href = url.toString();
      return true;
    },

    scan(root) {
      const selector = "a[href*='amazon.es']";
      let count = 0;
      if (root.matches?.(selector) && this.tagLink(root)) count++;
      root.querySelectorAll?.(selector).forEach(a => { if (this.tagLink(a)) count++; });
      return count;
    },

    watch() {
      const count = this.scan(document);
      this.log.info(`${count} enlaces etiquetados con ${site.amazonTag}`);

      new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            const n = this.scan(node);
            if (n) this.log.debug(`${n} enlaces nuevos etiquetados`);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    }
  };

  /* ==========================================================================
   * ANALÍTICAS
   * ======================================================================== */
  function loadAnalytics() {
    const log = createLog('analíticas');
    if (!site.analytics) return log.debug('Desactivadas en esta web.');
    if (window.beebomstats !== undefined) return log.debug('Ya cargadas por la página.');
    loadScript(CONFIG.ANALYTICS_URL);
  }

  /* ==========================================================================
   * VERIFICACIÓN DE EDAD
   * ======================================================================== */
  const AGE_CSS = `
    .age-overlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.85);
      backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center;
      z-index: 9999999; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .age-modal {
      background: #18181b; color: #fff; padding: 28px; border-radius: 18px;
      width: clamp(300px, 90%, 400px); box-shadow: 0 20px 50px rgba(0,0,0,0.6);
      text-align: center; border: 1px solid rgba(255,255,255,0.1);
    }
    .age-modal h2 { margin: 0 0 10px; font-size: 20px; font-weight: 700; }
    .age-modal p { margin: 0 0 24px; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
    .age-buttons { display: flex; gap: 12px; justify-content: center; }
    .age-btn { padding: 12px 22px; border: none; border-radius: 10px; cursor: pointer; font-weight: 600; font-size: 14px; transition: all 0.2s ease; flex: 1; }
    .age-yes { background: #2563eb; color: #fff; }
    .age-yes:hover { background: #1d4ed8; transform: translateY(-1px); }
    .age-no { background: #27272a; color: #e4e4e7; }
    .age-no:hover { background: #3f3f46; }
  `;

  const ageGate = {
    log: createLog('edad'),

    isConfirmed() {
      return store.get(CONFIG.AGE.KEY) === true
        || store.get(CONFIG.AGE.LEGACY_KEY)?.confirmed === true;
    },

    /** Resuelve cuando el usuario puede ver el contenido */
    ensure() {
      return new Promise((resolve) => {
        if (this.isConfirmed()) {
          this.log.info('Edad verificada previamente.');
          return resolve();
        }

        this.log.step('Mostrando verificación de edad.');
        injectStyle('age-styles', AGE_CSS);

        const overlay = document.createElement('div');
        overlay.className = 'age-overlay';
        overlay.setAttribute('data-am-ui', 'gate');
        overlay.innerHTML = `
          <div class="age-modal" role="dialog" aria-modal="true">
            <h2>Verificación de edad</h2>
            <p>Este sitio contiene contenido restringido. ¿Eres mayor de 18 años?</p>
            <div class="age-buttons">
              <button type="button" class="age-btn age-yes">Sí, soy mayor</button>
              <button type="button" class="age-btn age-no">No, salir</button>
            </div>
          </div>
        `;
        document.body.appendChild(overlay);

        overlay.querySelector('.age-yes').addEventListener('click', () => {
          this.log.info('Edad confirmada.');
          store.set(CONFIG.AGE.KEY, true);
          overlay.remove();
          resolve();
        });

        overlay.querySelector('.age-no').addEventListener('click', () => {
          this.log.info('Verificación rechazada. Redirigiendo...');
          window.location.href = CONFIG.AGE.EXIT_URL;
        });
      });
    }
  };

  /* ==========================================================================
   * GEOLOCALIZACIÓN
   * Orden: simulación → caché de sesión → Cloudflare → zona horaria.
   * ======================================================================== */
  const geo = {
    log: createLog('geo'),

    async fromCloudflare() {
      const res = await fetchWithTimeout(CONFIG.GEO.TRACE_URL, { cache: 'no-store' }, CONFIG.GEO.TIMEOUT_MS);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const match = (await res.text()).match(/^loc=([A-Z0-9]{2})$/m);
      if (!match || match[1] === 'XX' || match[1] === 'T1') throw new Error('Trace sin país válido');
      return match[1];
    },

    fromTimezone() {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return CONFIG.GEO.SPAIN_TIMEZONES.includes(tz) ? 'ESxxx' : null;
      } catch {
        return null;
      }
    },

    /** { country: 'ES' | 'MX' | … | null, source } */
    async getCountry() {
      // El país simulado no se guarda en caché: al quitarlo vuelve el real
      if (state.mock.location) return { country: state.mock.location, source: 'simulado' };

      const cached = store.get(CONFIG.GEO.CACHE_KEY, { session: true });
      if (cached) return { country: cached, source: 'caché de sesión' };

      try {
        const country = await this.fromCloudflare();
        store.set(CONFIG.GEO.CACHE_KEY, country, { session: true });
        return { country, source: 'Cloudflare' };
      } catch (err) {
        this.log.warn('Cloudflare no devolvió el país, se usa la zona horaria.', err);
        return { country: this.fromTimezone(), source: 'zona horaria' };
      }
    }
  };

  /* ==========================================================================
   * BOTÓN STICKY DE AMAZON
   * ======================================================================== */
  const STICKY_CSS = `
    #amz-sticky-bar {
      position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483000;
      display: flex; justify-content: center; padding: 12px 16px;
      background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,.15) 100%);
      pointer-events: none; font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif;
    }
    #amz-sticky-btn {
      pointer-events: auto; display: inline-flex; align-items: center; gap: 10px;
      background: #FF9900; color: #111; font-size: 16px; font-weight: 700; text-decoration: none;
      padding: 14px 28px; border-radius: 50px; box-shadow: 0 6px 18px rgba(0,0,0,.25);
      border: 2px solid #e88a00; transition: transform .15s ease, box-shadow .15s ease;
      animation: amz-pulse 2.2s ease-in-out infinite; max-width: 92vw;
    }
    #amz-sticky-btn:hover { transform: translateY(-3px) scale(1.03); box-shadow: 0 10px 24px rgba(0,0,0,.3); background: #ffa722; }
    #amz-sticky-btn svg { flex: 0 0 auto; width: 20px; height: 20px; }
    #amz-sticky-btn .amz-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    @keyframes amz-pulse {
      0%, 100% { box-shadow: 0 6px 18px rgba(255,153,0,.35); }
      50% { box-shadow: 0 6px 26px rgba(255,153,0,.75); }
    }
    @media (max-width: 480px) { #amz-sticky-btn { font-size: 14px; padding: 12px 20px; } }
  `;

  function initAmazonStickyButton() {
    const log = createLog('sticky');
    const title = (document.title || '').trim();
    if (!title || document.getElementById('amz-sticky-bar') || isStopped()) return;

    log.step('Mostrando botón sticky de Amazon.');
    const url = `https://www.amazon.es/s?k=${encodeURIComponent(title)}&tag=${encodeURIComponent(site.amazonTag)}`;
    injectStyle('amz-sticky-styles', STICKY_CSS);

    const bar = document.createElement('div');
    bar.id = 'amz-sticky-bar';
    bar.setAttribute('data-am-ui', 'ad');
    bar.innerHTML = `
      <a id="amz-sticky-btn" href="${escapeHtml(url)}" target="_blank" rel="nofollow sponsored noopener">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <path d="M6 6h12l1.5 12.5a2 2 0 0 1-2 2.2H6.5a2 2 0 0 1-2-2.2L6 6Z" stroke="#111" stroke-width="1.6"/>
          <path d="M9 6a3 3 0 0 1 6 0" stroke="#111" stroke-width="1.6"/>
        </svg>
        <span class="amz-label">Comprar ${escapeHtml(title)}</span>
      </a>
    `;
    document.body.appendChild(bar);
  }

  /* ==========================================================================
   * CAMPAÑAS: POPUP INICIAL + SLIDER INFERIOR ROTATIVO
   * El color sale de la campaña (variable CSS --am-accent).
   * ======================================================================== */
  const CAMPAIGN_CSS = `
    /* ---------- Popup (intersticial) ---------- */
    #offer-overlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.65);
      backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
      z-index: 9999998; display: flex; align-items: center; justify-content: center;
      opacity: 0; transition: opacity 0.4s ease;
    }
    #offer-overlay.visible { opacity: 1; }
    #offer-interstitial {
      background: #141416; color: #fff; border-radius: 20px; width: 92%; max-width: 420px;
      overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      position: relative; cursor: pointer; border: 1px solid rgba(255,255,255,0.12);
      box-shadow: 0 25px 50px -12px rgba(0,0,0,0.7);
      transform-origin: center bottom; transform: scale(0.92); opacity: 0;
      transition: transform 0.4s ease, opacity 0.4s ease;
    }
    #offer-overlay.visible #offer-interstitial { transform: scale(1); opacity: 1; }
    #offer-int-img-wrap { width: 100%; height: 210px; background: #1f1f23; }
    #offer-int-img { width: 100%; height: 100%; object-fit: cover; display: block; }
    /* Vídeo, imagen vertical o creatividad sin texto: se ve entera */
    #offer-int-img-wrap.full { height: auto; background: #000; line-height: 0; text-align: center; }
    #offer-int-img-wrap.full #offer-int-img { height: auto; max-height: 62vh; object-fit: contain; }
    #offer-int-img-wrap iframe { width: 100%; aspect-ratio: 16 / 9; border: 0; display: block; }
    #offer-int-img-wrap.vertical iframe { width: auto; height: 62vh; max-width: 100%; aspect-ratio: 9 / 16; margin: 0 auto; }
    #offer-int-body { padding: 20px; }
    #offer-int-img-wrap.none + #offer-int-body { padding-top: 52px; }
    #offer-int-img-wrap.none { display: none; }
    #offer-int-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    #offer-int-meta:empty { display: none; }
    .int-badge-store { background: var(--am-accent); color: var(--am-accent-text); font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 20px; }
    #offer-int-price { background: #dc2626; color: #fff; font-size: 13px; font-weight: 700; padding: 4px 10px; border-radius: 20px; }
    #offer-int-title, #offer-int-desc {
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    #offer-int-title { font-size: 16px; font-weight: 700; margin-bottom: 8px; color: #f4f4f5; }
    #offer-int-desc { font-size: 13px; color: #a1a1aa; }
    #offer-int-cta {
      display: flex; align-items: center; justify-content: center; width: 100%; margin-top: 20px;
      background: var(--am-accent); color: var(--am-accent-text); font-weight: 700; font-size: 14px; padding: 12px;
      border-radius: 12px; text-decoration: none; box-sizing: border-box;
    }
    #offer-close-btn {
      position: absolute; top: 12px; right: 12px; background: rgba(0,0,0,0.6);
      border: 1px solid rgba(255,255,255,0.1); color: #fff; border-radius: 50%;
      width: 32px; height: 32px; font-size: 14px; cursor: pointer;
      display: flex; align-items: center; justify-content: center; z-index: 2;
    }

    /* ---------- Slider inferior ---------- */
    #offer-banner {
      position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%) translateY(140%);
      width: calc(100% - 24px); max-width: 860px; background: #18181b; color: #fff;
      z-index: 999999; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; gap: 14px; cursor: pointer; opacity: 0;
      border-radius: 16px; border: 1px solid rgba(255,255,255,0.12);
      box-shadow: 0 16px 32px -8px rgba(0,0,0,0.6);
      transition: opacity 0.4s ease, transform 0.5s cubic-bezier(0.16, 1, 0.3, 1);
      box-sizing: border-box;
    }
    #offer-banner.visible { opacity: 1; transform: translateX(-50%) translateY(0); }
    #offer-banner > * { transition: opacity 0.25s ease; }
    #offer-banner.swapping > * { opacity: 0; }
    #offer-banner .offer-left { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1; }
    #offer-banner .offer-img {
      width: 70px; height: 70px; object-fit: cover; border-radius: 10px; flex-shrink: 0;
      background: #27272a; border: 1px solid rgba(255,255,255,0.08);
    }
    #offer-banner .offer-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    #offer-banner .offer-title { font-size: 14px; font-weight: 600; color: #f4f4f5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #offer-banner .offer-desc { font-size: 12px; color: #a1a1aa; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #offer-banner .offer-sub { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
    #offer-banner .offer-price {
      background: rgba(220,38,38,0.25); color: #f87171; border: 1px solid rgba(220,38,38,0.4);
      padding: 2px 9px; border-radius: 6px; font-size: 13px; font-weight: 700;
    }
    #offer-banner .offer-cta {
      flex-shrink: 0; background: var(--am-accent); padding: 10px 16px; border-radius: 10px; font-weight: 700;
      font-size: 13px; text-decoration: none; color: var(--am-accent-text); white-space: nowrap; transition: filter 0.2s;
    }
    #offer-banner .offer-cta:hover { filter: brightness(0.92); }
    #offer-banner .offer-banner-close {
      position: absolute; top: -10px; right: -10px; width: 26px; height: 26px;
      border-radius: 50%; border: 1px solid rgba(255,255,255,0.2); background: #27272a;
      color: #fff; font-size: 12px; line-height: 1; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 10px rgba(0,0,0,0.4); padding: 0;
    }
    #offer-banner .offer-banner-close:hover { background: #3f3f46; }

    @media (max-width: 640px) {
      #offer-banner { padding: 8px 10px; gap: 10px; }
      #offer-banner .offer-img { width: 56px; height: 56px; }
      #offer-banner .offer-title { font-size: 12px; }
      #offer-banner .offer-desc { display: none; }
      #offer-banner .offer-cta { padding: 8px 12px; font-size: 12px; }
    }
  `;

  /** Texto negro o blanco según lo claro que sea el color de acento */
  function accentTextColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#fff';
    const n = parseInt(m[1], 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#000' : '#fff';
  }

  /** Primera campaña activa que encaja con esta web y este país */
  function resolveCampaign(country) {
    const forced = state.mock.campaign; // ?am_campaign=ID
    for (const raw of CAMPAIGNS) {
      const c = { ...CAMPAIGN_DEFAULTS, ...raw };
      if (!c.id || !(c.items || c.feed || c.script)) continue;
      c.closeOpen = normalizeCloseOpen(c.closeOpen);
      c.popupCta = c.popupCta || c.cta;
      if (forced) {
        if (c.id.toLowerCase() === forced) return Object.freeze(c);
        continue;
      }
      if (!c.enabled) continue;
      if (c.sites && !hostMatches(c.sites)) continue;
      if (c.excludeSites && hostMatches(c.excludeSites)) continue;
      if (c.countries && !c.countries.includes(country)) continue;
      if (c.excludeCountries && c.excludeCountries.includes(country)) continue;
      return Object.freeze(c);
    }
    return null;
  }

  /** ID de un vídeo de YouTube a partir de su enlace (watch, youtu.be, shorts, embed) o del propio ID */
  function youtubeId(value) {
    const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/|^)([\w-]{11})(?:$|[?&#/])/.exec(value);
    return m ? m[1] : '';
  }

  /**
   * Convierte un elemento de items o del JSON en { title, image, url, … } o null.
   * Acepta el formato propio (title/image/url) y el de feed de producto de Awin
   * (product_name, merchant_image_url, aw_deep_link, display_price…).
   */
  function normalizeItem(raw, campaign) {
    if (!raw || typeof raw !== 'object') return null;
    const pick = (...keys) => {
      for (const k of keys) {
        const v = raw[k];
        if (v != null && String(v).trim() !== '') return String(v).trim();
      }
      return '';
    };

    const title = pick('title', 'name', 'product_name');
    const image = pick('image', 'img', 'imagen', 'merchant_image_url');
    const url   = pick('url', 'link', 'href', 'aw_deep_link');
    const video = pick('video');
    const youtubeUrl = pick('youtube');
    const youtube = youtubeId(youtubeUrl);
    const media = image || video || youtube;
    if (!/^(https?:\/\/|\/(?!\/))/i.test(url)) return null;
    if (!media && !(title && campaign.items)) return null;

    let price = pick('price', 'display_price', 'search_price');
    if (/^[\d.,\s]+$/.test(price)) price += ' €'; // solo número → se añade €

    const cta = pick('cta');
    return {
      title,
      image,
      video,
      youtube,
      poster: pick('poster'),
      controls: raw.controls === true,
      vertical: raw.vertical === true || /\/shorts\//.test(youtubeUrl),
      thumb: image || pick('poster') || (youtube ? `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg` : ''),
      url,
      price,
      description: pick('description', 'desc', 'text', 'texto'),
      badge: pick('badge') || campaign.label,
      cta: cta || campaign.cta,
      popupCta: cta || campaign.popupCta
    };
  }

  /**
   * Elementos de una campaña (items, o el JSON de feed, que se descarga una vez): rota los elementos sin
   * repetir y solo devuelve uno cuando su imagen ya está descargada.
   */
  function createFeed(campaign, log) {
    let items = [];
    let queue = [];
    let lastUrl = null;

    async function load() {
      const data = campaign.items || await fetchJson(campaign.feed, CONFIG.CAMPAIGN.FETCH_TIMEOUT_MS);
      const list = (Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : [data])).filter(i => !i?.script);
      items = list.map(r => normalizeItem(r, campaign)).filter(Boolean);
      log.info(`${items.length} elementos válidos de ${list.length}`, campaign.feed || 'items');
      if (!items.length) throw new Error('No hay elementos válidos: hace falta url y además image, video, youtube o title');
    }

    function takeCandidate() {
      if (!queue.length) queue = shuffle([...items]);
      let candidate = queue.pop();
      // Evita repetir el mismo dos veces seguidas al rebarajar
      if (candidate.url === lastUrl && queue.length) {
        queue.unshift(candidate);
        candidate = queue.pop();
      }
      return candidate;
    }

    /** Siguiente elemento listo para pintar, o null */
    async function next() {
      if (!items.length) await load();

      for (let i = 0; i < CONFIG.CAMPAIGN.MAX_IMAGE_ATTEMPTS && items.length; i++) {
        const item = takeCandidate();
        try {
          if (item.video) await preloadVideo(item.video, CONFIG.CAMPAIGN.IMAGE_TIMEOUT_MS);
          else if (item.image && !item.youtube) await preloadImage(item.image, CONFIG.CAMPAIGN.IMAGE_TIMEOUT_MS);
          lastUrl = item.url;
          log.debug(`Elemento listo: ${item.title}`);
          return item;
        } catch {
          log.warn('Imagen o vídeo no disponible, se descarta:', item.video || item.image);
          items = items.filter(o => o !== item);
          queue = queue.filter(o => o !== item);
        }
      }
      return null;
    }

    return { next, get size() { return items.length; } };
  }

  /* ==========================================================================
   * BANNER EXTERNO (juegosboom u otro script)
   * El banner lo pinta un script ajeno, así que se mira cada clic antes de que
   * le llegue:
   *   - botón de cerrar o fondo → interstitial.closed()  (smartlink)
   *   - enlace del banner       → interstitial.contentClicked()  (solo el contenido)
   *   - cualquier otra cosa     → nada; el popunder tampoco usa ese clic
   * Los selectores van en campaign.banner; sin ellos la detección es automática.
   * Limitación: los clics dentro de un <iframe> (p. ej. jugando) no llegan aquí.
   * ======================================================================== */
  const externalBanner = {
    log: createLog('banner externo'),
    closedOnce: false,

    isCloseEl(el, sel) {
      if (sel.close) return !!el.matches?.(sel.close);
      const attrs = [el.id, el.getAttribute?.('class'), el.getAttribute?.('aria-label'), el.getAttribute?.('title')]
        .filter(Boolean).join(' ');
      if (/close|cerrar|dismiss/i.test(attrs)) return true;
      const txt = (el.textContent || '').trim();
      return txt.length <= 7 && /^(×|✕|✖|x|cerrar|close)$/i.test(txt);
    },

    /** Contenedor del banner en la ruta del clic, o undefined */
    findRoot(path, sel) {
      if (sel.root) return path.find(el => el.matches?.(sel.root));
      // Automático: elemento fijo que además tiene un botón de cerrar
      return path.find(el => {
        if (el === document.body || el === document.documentElement || isOwnUi(el)) return false;
        if (getComputedStyle(el).position !== 'fixed') return false;
        return [...(el.shadowRoot || el).querySelectorAll('button, a, span, div, [role="button"]')]
          .some(child => this.isCloseEl(child, sel));
      });
    },

    findUrl(root) {
      return (root.shadowRoot || root).querySelector('a[href^="http"]')?.href || null;
    },

    /** ¿Sigue el intersticial en pantalla? Solo se sabe si hay sel.root y sel.open */
    isOpen(campaign) {
      const sel = campaign.banner || {};
      if (!sel.root || !sel.open) return false;
      const root = document.querySelector(sel.root);
      return !!root && !!(root.shadowRoot || root).querySelector(sel.open);
    },

    /** Activa la escucha para la campaña (antes de cargar su script) */
    watch(campaign) {
      const sel = campaign.banner || {};

      // Fase de captura en window: se ejecuta antes que el propio banner,
      // aunque este pare la propagación del clic
      window.addEventListener('click', (e) => {
        if (state.stopped || !e.isTrusted) return;
        const path = e.composedPath().filter(n => n.nodeType === 1);
        const root = this.findRoot(path, sel);
        if (!root) return;
        e.amInBanner = true; // el popunder no usa este clic

        const inside = path.slice(0, path.indexOf(root));
        const isClose = inside.slice(0, 4).some(el => this.isCloseEl(el, sel))
          || (!!sel.backdrop && !!path[0].matches(sel.backdrop));
        if (isClose) {
          if (this.closedOnce) return;
          this.closedOnce = true;
          this.log.info('Cierre del banner externo detectado.');
          return interstitial.closed(campaign, this.findUrl(root), this.log);
        }
        if (inside.some(el => el.matches('a[href]'))) interstitial.contentClicked(campaign, this.log);
      }, true);
    }
  };

  const campaignUi = {
    log: createLog('campaña'),
    started: false,

    keys: (campaign) => ({
      popup: `am_popup_${campaign.id}`,
      sliderClosed: `am_slider_closed_${campaign.id}`
    }),

    applyAccent(el, campaign) {
      el.style.setProperty('--am-accent', campaign.accent);
      el.style.setProperty('--am-accent-text', accentTextColor(campaign.accent));
    },

    /* ---------- Slider ---------- */
    renderSlider(banner, item, campaign) {
      const sub = item.price
        ? `<div class="offer-sub"><span class="offer-price">💰 ${escapeHtml(item.price)}</span></div>`
        : (item.description ? `<div class="offer-desc">${escapeHtml(item.description)}</div>` : '');

      banner.innerHTML = `
        <div class="offer-left">
          ${item.thumb ? `<img class="offer-img" src="${escapeHtml(item.thumb)}" alt="">` : ''}
          <div class="offer-info">
            <div class="offer-title">${escapeHtml(item.title || item.badge)}</div>
            ${sub}
          </div>
        </div>
        <a class="offer-cta" target="_blank" rel="${escapeHtml(campaign.rel)}" href="${escapeHtml(item.url)}">${escapeHtml(item.cta)} →</a>
        <button type="button" class="offer-banner-close" aria-label="Cerrar">✕</button>
      `;
      banner.onclick = (e) => {
        if (e.target.closest('.offer-banner-close')) return this.closeSlider(banner, campaign);
        this.log.info(`Clic en el slider: ${item.title}`);
        if (e.target.closest('.offer-cta')) return; // el enlace ya abre la página
        openInNewTab(item.url);
      };
    },

    closeSlider(banner, campaign) {
      this.log.info('Slider cerrado por el usuario.');
      banner.dataset.closed = '1'; // detiene la rotación
      flag.set(this.keys(campaign).sliderClosed, CONFIG.CAMPAIGN.SLIDER_CLOSED_TTL_MS);
      banner.classList.remove('visible');
      setTimeout(() => banner.remove(), 500);
    },

    async swapSlider(banner, item, campaign) {
      banner.classList.add('swapping');
      await wait(250);
      this.renderSlider(banner, item, campaign);
      banner.classList.remove('swapping');
    },

    /**
     * Rotación: el siguiente cambio se programa cuando el anterior ha
     * terminado (elemento + imagen cargados), así nunca queda vacío.
     * No rota con la pestaña oculta ni con el ratón encima.
     */
    startRotation(banner, feed, campaign) {
      if (feed.size < 2) return this.log.debug('Un solo elemento: el slider no rota.');

      const scheduleNext = () => setTimeout(async () => {
        if (banner.dataset.closed || !banner.isConnected || state.stopped) return;
        if (!document.hidden && !banner.matches(':hover')) {
          try {
            const item = await feed.next();
            if (item && banner.isConnected) await this.swapSlider(banner, item, campaign);
          } catch (err) {
            this.log.warn('No se pudo rotar el slider:', err);
          }
        }
        if (feed.size >= 2) scheduleNext();
      }, CONFIG.CAMPAIGN.ROTATION_MS);

      scheduleNext();
    },

    showSlider(item, feed, campaign) {
      if (isStopped()) return;
      const banner = document.createElement('div');
      banner.id = 'offer-banner';
      banner.setAttribute('data-am-ui', 'ad');
      this.applyAccent(banner, campaign);
      this.renderSlider(banner, item, campaign);
      document.body.appendChild(banner);
      void banner.offsetWidth;
      banner.classList.add('visible');
      this.log.step('Slider visible.');
      this.startRotation(banner, feed, campaign);
    },

    /* ---------- Popup ---------- */
    /** Parte de arriba del popup: vídeo, YouTube, imagen o nada */
    mediaHtml(item) {
      const hasText = !!(item.title || item.description);
      const cls = ['full', item.vertical ? 'vertical' : ''].join(' ').trim();
      if (item.video) {
        return `<div id="offer-int-img-wrap" class="${cls}">
          <video id="offer-int-img" src="${escapeHtml(item.video)}" ${item.poster ? `poster="${escapeHtml(item.poster)}"` : ''} autoplay muted loop playsinline ${item.controls ? 'controls' : ''}></video>
        </div>`;
      }
      if (item.youtube) {
        const id = item.youtube;
        return `<div id="offer-int-img-wrap" class="${cls}">
          <iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0&loop=1&playlist=${id}"
            title="${escapeHtml(item.title || 'Vídeo')}" allow="autoplay; encrypted-media; fullscreen" allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"></iframe>
        </div>`;
      }
      if (item.image) {
        return `<div id="offer-int-img-wrap" class="${!hasText || item.vertical ? cls : ''}">
          <img id="offer-int-img" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}">
        </div>`;
      }
      return '<div id="offer-int-img-wrap" class="none"></div>';
    },

    /** Textos y botón. Una imagen o vídeo sin textos no lleva: todo él es el enlace */
    bodyHtml(item, meta, campaign) {
      const clickableMedia = (item.image || item.video) && !item.controls && !item.youtube;
      if (clickableMedia && !item.title && !item.description && !meta) return '';
      return `<div id="offer-int-body">
        <div id="offer-int-meta">${meta}</div>
        ${item.title ? `<div id="offer-int-title">${escapeHtml(item.title)}</div>` : ''}
        ${item.description ? `<div id="offer-int-desc">${escapeHtml(item.description)}</div>` : ''}
        <a id="offer-int-cta" href="${escapeHtml(item.url)}" target="_blank" rel="${escapeHtml(campaign.rel)}">
          ${escapeHtml(item.popupCta)} →
        </a>
      </div>`;
    },

    /** Muestra el popup grande; resuelve cuando se ha cerrado */
    showPopup(item, campaign) {
      return new Promise((resolve) => {
        const meta = (item.badge ? `<span class="int-badge-store">${escapeHtml(item.badge)}</span>` : '')
          + (item.price ? `<span id="offer-int-price">${escapeHtml(item.price)}</span>` : '');

        const overlay = document.createElement('div');
        overlay.id = 'offer-overlay';
        overlay.setAttribute('data-am-ui', 'ad');
        this.applyAccent(overlay, campaign);
        overlay.innerHTML = `
          <div id="offer-interstitial" role="dialog" aria-modal="true" aria-label="${escapeHtml(item.title || 'Anuncio')}">
            <button id="offer-close-btn" type="button" aria-label="Cerrar">✕</button>
            ${this.mediaHtml(item)}
            ${this.bodyHtml(item, meta, campaign)}
          </div>
        `;
        document.body.appendChild(overlay);
        void overlay.offsetWidth; // fuerza reflow para que la transición de entrada funcione
        overlay.classList.add('visible');
        const videoEl = overlay.querySelector('video');
        if (videoEl) {
          videoEl.muted = true; // sin esto algunos navegadores no lo arrancan solo
          videoEl.play().catch(() => this.log.debug('El navegador no deja arrancar el vídeo solo.'));
        }
        flag.set(this.keys(campaign).popup, CONFIG.CAMPAIGN.POPUP_TTL_MS); // con TTL 0 no guarda nada
        this.log.step(`Popup visible: ${item.title || item.url}`);

        let closed = false;
        const close = (how) => {
          if (closed) return;
          closed = true;
          this.log.info(`Popup cerrado (${how}).`);
          clearTimeout(autoCloseTimer);
          document.removeEventListener('keydown', onKeyDown);
          overlay.classList.remove('visible'); // animación de "hacerse pequeño"
          setTimeout(() => {
            overlay.remove();
            resolve(); // al resolver, run() muestra el slider
          }, 400);
        };

        const onKeyDown = (e) => { if (e.key === 'Escape') close('Escape'); };

        // Duración: la de la campaña (popupMs) o la general. 0 = no se cierra solo
        const visibleMs = campaign.popupMs ?? CONFIG.CAMPAIGN.POPUP_AUTOCLOSE_MS;
        const autoCloseTimer = visibleMs > 0 ? setTimeout(() => close('automático'), visibleMs) : null;

        overlay.addEventListener('click', (e) => {
          if (closed) return;
          // CERRAR: ✕ o clic fuera de la tarjeta → smartlink (según closeOpen)
          const onCloseBtn = !!e.target.closest('#offer-close-btn');
          if (onCloseBtn || e.target === overlay) {
            interstitial.closed(campaign, item.url, this.log);
            return close(onCloseBtn ? 'botón ✕' : 'clic fuera');
          }
          if (e.target.closest('video[controls]')) return; // está usando los controles

          // CONTENIDO: el botón ya es un enlace; en el resto de la tarjeta se abre aquí
          interstitial.contentClicked(campaign, this.log);
          if (!e.target.closest('#offer-int-cta')) openInNewTab(item.url);
          close('clic en el contenido');
        });
        document.addEventListener('keydown', onKeyDown);
      });
    },

    /**
     * Campaña con script externo: lo carga y espera holdMs para que su
     * intersticial no coincida con el popunder ni con PopAds.
     */
    async runScript(campaign, finish) {
      if (isStopped()) return finish('parada por AdSense');
      this.log.step(`Campaña "${campaign.id}" → cargando script propio.`);
      externalBanner.watch(campaign);
      const script = loadScript(campaign.script);
      script.onerror = () => this.log.error(`No se pudo cargar ${campaign.script}`);
      if (campaign.holdMs > 0) await wait(campaign.holdMs);
      // Si el intersticial sigue abierto, popunder y PopAds esperan a que se cierre
      while (externalBanner.isOpen(campaign)) await wait(500);
      return finish('script cargado');
    },

    /**
     * Ejecuta una campaña. Nada se pinta hasta que el primer elemento (y su
     * imagen) está cargado. Con POPUP_TTL_MS = 0 el popup sale en todas las
     * páginas; con TTL > 0, como mucho una vez cada POPUP_TTL_MS.
     *
     * Resuelve cuando ya no hay popup en pantalla (slider visible, nada que
     * mostrar o error), para que lo siguiente no coincida con el popup.
     * Además lanza el evento 'appmanager:banner' por compatibilidad.
     */
    async run(campaign) {
      const log = this.log;
      const finish = (result) => {
        state.campaignResult = result;
        log.info(`Resultado: ${result}`);
        document.dispatchEvent(new CustomEvent('appmanager:banner', { detail: { campaign: campaign.id, result } }));
        return result;
      };

      if (this.started || document.querySelector('#offer-overlay[data-am-ui], #offer-banner[data-am-ui]')) {
        log.warn('La campaña ya se había iniciado en esta página; se ignora la segunda llamada.');
        return 'duplicada';
      }
      this.started = true;

      if (campaign.script) return this.runScript(campaign, finish);

      // Scripts dentro de items: sorteo entre ellos y el resto de elementos
      const scripts = (campaign.items || []).filter(i => i?.script);
      if (scripts.length) {
        const own = campaign.items.length - scripts.length;
        const pool = scripts.map(i => ({ item: i, weight: Number(i.weight ?? 1) || 0 }));
        if (own) pool.push({ item: null, weight: own });
        const { item } = pickWeighted(pool);
        log.info(`Sorteo: ${item ? item.script : 'anuncio propio'}`);
        if (item) {
          return this.runScript({ ...campaign, script: item.script, holdMs: item.holdMs ?? campaign.holdMs, banner: item.banner }, finish);
        }
      }

      // Con TTL 0 se ignoran las marcas (también las guardadas por versiones anteriores)
      const keys = this.keys(campaign);
      const popupSeen = CONFIG.CAMPAIGN.POPUP_TTL_MS > 0 && flag.get(keys.popup);
      const sliderClosed = CONFIG.CAMPAIGN.SLIDER_CLOSED_TTL_MS > 0 && flag.get(keys.sliderClosed);
      const wantPopup = campaign.popup && !popupSeen;
      const wantSlider = campaign.slider && !sliderClosed;
      log.step(`Campaña "${campaign.id}" → popup: ${wantPopup ? 'sí' : 'no (ya visto o desactivado)'}, slider: ${wantSlider ? 'sí' : 'no (cerrado o desactivado)'}`);

      if (!wantPopup && !wantSlider) return finish('nada que mostrar');

      const feed = createFeed(campaign, log);
      let first = null;
      try {
        first = await feed.next();
      } catch (err) {
        log.error('Error al cargar el JSON de la campaña:', err);
      }

      if (isStopped()) return finish('parada por AdSense');
      if (!first) return finish('sin elementos');

      injectStyle('offer-styles', CAMPAIGN_CSS);

      if (wantPopup) await this.showPopup(first, campaign);
      if (isStopped()) return finish('parada por AdSense');

      if (wantSlider) {
        this.showSlider(first, feed, campaign);
        return finish(wantPopup ? 'popup y slider' : 'solo slider');
      }
      return finish('solo popup');
    }
  };

  /* ==========================================================================
   * SMARTLINK POPUNDER Y POPADS
   * ======================================================================== */
  const popunder = {
    log: createLog('popunder'),
    started: false,

    /** Prepara el popunder para el primer clic. Devuelve true si queda activo. */
    init() {
      if (state.popunderDone) { this.log.debug('No hace falta: el intersticial ya hizo su parte.'); return false; }
      if (this.started) return true;
      if (!site.popunder) { this.log.debug('Desactivado en esta web.'); return false; }

      // Con TTL 0 sale en cada página (se ignoran marcas antiguas)
      const ttl = CONFIG.POPUNDER.TTL_MS;
      if (ttl > 0 && store.get(CONFIG.POPUNDER.KEY)) { this.log.debug('Ya se abrió en las últimas horas.'); return false; }
      this.started = true;
      this.log.step('Popunder preparado para el primer clic.');

      const root = document.documentElement;
      const onClick = (e) => {
        // Los clics en nuestros widgets o en el banner externo no cuentan
        if (isOwnUi(e.target) || e.amInBanner) return;
        root.removeEventListener('click', onClick);
        if (state.stopped || state.popunderDone || (ttl > 0 && store.get(CONFIG.POPUNDER.KEY))) return;
        openPopup(smartlinkUrl());
        if (ttl > 0) store.set(CONFIG.POPUNDER.KEY, true, { ttl });
        this.log.info('Popunder abierto.');
      };
      root.addEventListener('click', onClick);
      return true;
    }
  };

  function loadPopAdsScripts() {
    if (isStopped()) return;
    createLog('popads').step('Cargando PopAds + Adsterra.');

    // popads.net (código del proveedor, sin modificar)
    (function(){var q=window,t="d30a423e37fe9b7888b7e8f56a20e472",f=[["siteId",750+158+222+4934385],["minBid",0.000001],["popundersPerIP","0"],["delayBetween",0],["default","https://compiledonatevanity.com/vg3ejyvbq?key=ca6fe018d69873f98382f717bc646ca6"],["defaultPerDay",0],["topmostLayer","auto"]],a=["d3d3LmludGVsbGlnZW5jZWFkeC5jb20vc2V4dC1hbGwuY3Nz","ZDJrbHg4N2Jnem5nY2UuY2xvdWRmcm9udC5uZXQvYkdEL2xtYXBsZS5taW4uanM="],d=-1,i,b,v=function(){clearTimeout(b);d++;if(a[d]&&!(1814345022000<(new Date).getTime()&&1<d)){i=q.document.createElement("script");i.type="text/javascript";i.async=!0;var y=q.document.getElementsByTagName("script")[0];i.src="https://"+atob(a[d]);i.crossOrigin="anonymous";i.onerror=v;i.onload=function(){clearTimeout(b);q[t.slice(0,16)+t.slice(0,16)]||v()};b=setTimeout(v,5E3);y.parentNode.insertBefore(i,y)}};if(!q[t]){try{Object.freeze(q[t]=f)}catch(e){}v()}})();

    // Adsterra popunder + social bar
    loadScript(pickRandom(CONFIG.POPUNDER.ADSTERRA_POPUNDERS));
    loadScript(CONFIG.POPUNDER.ADSTERRA_SOCIAL);
  }

  /* ==========================================================================
   * ACCIONES ALEATORIAS
   * Cada acción devuelve (o resuelve con):
   *   true       → ha hecho algo; no se prueba otra
   *   'motivo'   → no aplica en este visitante; se prueba otra al azar
   * Para añadir una: escríbela aquí y dale peso en ACTION_WEIGHTS (arriba).
   * ======================================================================== */
  const ACTION_FNS = {
    /** Solo el popunder del smartlink */
    smartlink: () => popunder.init() || 'popunder no disponible'
  };

  function pickWeighted(list) {
    const total = list.reduce((sum, a) => sum + a.weight, 0);
    let r = Math.random() * total;
    for (const a of list) {
      r -= a.weight;
      if (r < 0) return a;
    }
    return list[list.length - 1];
  }

  /** Prueba acciones al azar hasta que una haga algo. Resuelve con su nombre o null. */
  async function runRandomAction() {
    const log = createLog('acciones');
    let pool = Object.entries(ACTION_WEIGHTS)
      .filter(([name, weight]) => weight > 0 && ACTION_FNS[name])
      .map(([name, weight]) => ({ name, weight, fn: ACTION_FNS[name] }));

    log.debug('Candidatas: ' + pool.map(a => `${a.name}(${a.weight})`).join(', '));

    while (pool.length) {
      if (isStopped()) return null;
      const action = pickWeighted(pool);
      pool = pool.filter(a => a !== action);
      try {
        const result = await action.fn();
        if (result === true) {
          state.actions.push(action.name);
          log.step(`Acción elegida: ${action.name}`);
          return action.name;
        }
        log.info(`${action.name} no aplica (${result || 'sin motivo'}), se prueba otra.`);
      } catch (err) {
        log.error(`Error en la acción ${action.name}:`, err);
      }
    }

    log.info('Ninguna acción aplicable.');
    return null;
  }

  /* ==========================================================================
   * ESTRATEGIAS POR REGIÓN
   * La campaña va siempre primero; lo demás espera a que el popup se cierre.
   * ======================================================================== */
  async function runCampaignIfAny() {
    const log = createLog('campaña');
    if (!site.campaigns) {
      log.info('Campañas desactivadas en esta web.');
      return;
    }
    const campaign = resolveCampaign(state.country);
    state.campaign = campaign?.id || null;
    if (!campaign) {
      log.info(`Ninguna campaña para ${BARE_HOST} / ${state.country || 'país desconocido'}.`);
      return;
    }
    log.info(`Campaña elegida: ${campaign.id}`, campaign);
    await campaignUi.run(campaign);
  }

  async function runSpain() {
    const log = createLog('españa');

    if (site.spainMode === 'sticky') initAmazonStickyButton();
    else if (site.spainMode === 'campaign') await runCampaignIfAny();
    else log.info('spainMode "none": sin campaña ni botón.');

    if (site.actionsInSpain && !isStopped()) {
      log.info('Acciones aleatorias activas también en España en esta web.');
      runRandomAction();
    }
  }

  async function runInternational() {
    await runCampaignIfAny();
    if (isStopped()) return;

    popunder.init();
    await runRandomAction();

    // PopAds captura cualquier clic: se carga cuando la acción aleatoria ya no puede pisarse con él
    if (site.popAds) loadPopAdsScripts();
  }

  /* ==========================================================================
   * WIDGETS DE VERSIONES ANTIGUAS
   * Si una web sigue cargando una copia antigua del script (v1, facha.js…),
   * sus popups no llevan data-am-ui: se retiran en cuanto aparecen, para que
   * solo se vea lo que decide esta versión. Se avisa en consola para que
   * puedas quitar el include duplicado de la web.
   * ======================================================================== */
  const LEGACY_SELECTORS = [
    '#offer-overlay:not([data-am-ui])',   // popup de chollos de la v1/v2
    '#offer-banner:not([data-am-ui])',    // slider de chollos de la v1/v2
    '#ofertas-banner-widget',             // widget de arriba a la derecha (facha.js)
    '#amz-sticky-bar:not([data-am-ui])'   // botón sticky de la v1
  ].join(', ');

  const legacy = {
    log: createLog('legado'),
    removed: 0,

    sweep(root = document) {
      const found = [];
      if (root.nodeType === 1 && root.matches(LEGACY_SELECTORS)) found.push(root);
      root.querySelectorAll?.(LEGACY_SELECTORS).forEach(el => found.push(el));
      found.forEach(el => {
        el.remove();
        this.removed++;
        this.log.warn(`Retirado #${el.id} de una versión antigua. Revisa si la web carga el script dos veces.`);
      });
    },

    watch() {
      this.sweep();
      new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) this.sweep(node);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    }
  };

  /* ==========================================================================
   * API PÚBLICA (consola)
   * ======================================================================== */
  function resetStoredFlags() {
    const keys = [
      CONFIG.POPUNDER.KEY,
      ...CAMPAIGNS.filter(c => c.id).flatMap(c => Object.values(campaignUi.keys(c)))
    ];
    keys.forEach(k => flag.remove(k));
    store.remove(CONFIG.GEO.CACHE_KEY, { session: true });
    createLog('reset').warn('Marcas borradas (popup visto, slider cerrado, popunder, país).');
  }

  function exposeApi() {
    window.isAdultWeb = site.adult; // compatibilidad con otros scripts
    window.AppManager = {
      version: VERSION,
      site,
      state,
      trace,
      get country() { return state.country; },
      /** Scripts de publicidad cargados en la página (para ver duplicados) */
      scripts() {
        const list = [...document.scripts].map(sc => sc.src).filter(src => /bitelchux|appmanager|facha|juegosboom|chollo/i.test(src));
        console.table(list.map(src => ({ src })));
        return list;
      },
      report() {
        console.table(trace.map(({ ms, level, area, msg }) => ({ ms, level, area, msg })));
        return state;
      },
      reset: resetStoredFlags
    };
  }

  /* ==========================================================================
   * INICIALIZACIÓN
   * ======================================================================== */
  /**
   * Simulaciones. El parámetro de URL se guarda en la sesión de la pestaña,
   * así sigue activo al navegar por otras páginas de la web.
   * ?mocklocation=off / ?mockadsense=off / ?am_closeopen=off lo quitan.
   */
  const MOCK_KEYS = { location: 'am_mock_location', adsense: 'am_mock_adsense', closeOpen: 'am_mock_closeopen', campaign: 'am_mock_campaign' };

  function readMockParam(param, key) {
    const raw = QUERY.get(param);
    if (raw === null) return store.get(key, { session: true });
    const value = raw.trim().toLowerCase();
    if (value === '' || value === 'off') {
      store.remove(key, { session: true });
      return null;
    }
    store.set(key, value, { session: true });
    return value;
  }

  /** '1'/'true' → true, '0'/'false' → false, otro → fallback */
  const parseBool = (v, fallback = null) =>
    (v === '1' || v === 'true') ? true : (v === '0' || v === 'false') ? false : fallback;

  function readMocks() {
    const loc = readMockParam('mocklocation', MOCK_KEYS.location);
    state.mock.location = loc ? loc.toUpperCase()
      : (MOCK_LOCATION ? String(MOCK_LOCATION).toUpperCase() : null);

    state.mock.adsense = parseBool(readMockParam('mockadsense', MOCK_KEYS.adsense), MOCK_ADSENSE);
    state.mock.closeOpen = parseBool(readMockParam('am_closeopen', MOCK_KEYS.closeOpen));

    state.mock.campaign = readMockParam('am_campaign', MOCK_KEYS.campaign);

    // Webs forzadas a "sin AdSense": ignora la detección real y la simulación por URL
    if (FORCE_NO_ADSENSE) state.mock.adsense = false;
  }

  async function init() {
    const log = createLog('init');
    readMocks();
    exposeApi();

    log.step(`AppManager v${VERSION} en ${BARE_HOST} (config: ${site.configKey || 'por defecto'})`);
    if (state.mock.location) log.warn(`País SIMULADO: ${state.mock.location} (quítalo con ?mocklocation=off)`);
    if (FORCE_NO_ADSENSE) {
      log.info('Web en NO_ADSENSE_HOSTS: se considera siempre sin AdSense.');
    } else if (state.mock.adsense !== null) {
      log.warn(`AdSense SIMULADO: ${state.mock.adsense ? 'sí' : 'no'}`);
    }
    if (state.mock.closeOpen !== null) log.warn(`"Abrir al cerrar" FORZADO: ${state.mock.closeOpen ? 'siempre' : 'nunca'} (quítalo con ?am_closeopen=off)`);
    if (state.mock.campaign) log.warn(`Campaña FORZADA: ${state.mock.campaign} (quítala con ?am_campaign=off)`);
    if (window.dontForceGameClick === true) log.info('window.dontForceGameClick = true: cerrar el intersticial no abrirá nada.');
    if (QUERY.has('am_reset')) resetStoredFlags();

    // 1. Siempre
    affiliate.watch();
    loadAnalytics();

    // 2. AdSense: si está, no se hace nada más (en NO_ADSENSE_HOSTS nunca)
    const adsenseReason = adsense.detect();
    if (adsenseReason) {
      adsense.stop(adsenseReason);
      return;
    }
    adsense.watchLate();
    legacy.watch();

    // 3. Tráfico chuscountry
    if (QUERY.get('utm_source') === 'chuscountry') {
      log.step('utm_source=chuscountry → redirección al smartlink.');
      window.location.href = smartlinkUrl();
      return;
    }

    // 4. Edad
    if (site.adult) await ageGate.ensure();

    // 5. País y tier
    const { country, source } = await geo.getCountry();
    state.country = country;
    state.countrySource = source;
    state.tier = countryTier(country);
    window.cfpais = country === 'ESxxx' ? 'spain' : (country || undefined); // compatibilidad
    createLog('geo').step(`País: ${country || 'desconocido'} (${source}), ${state.tier}`);

    if (isStopped()) return;

    // 6-7. Publicidad según región
    if (country === 'ESxxx') await runSpain();
    else await runInternational();

    log.debug('Flujo terminado.', state);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
