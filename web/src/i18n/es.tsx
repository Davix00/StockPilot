import { int, plural } from '../ui/format.ts'
import type { Messages } from './en.tsx'

const lines = (n: number) => plural(n, 'línea')
const units = (n: number) => plural(n, 'unidad', 'unidades')
const days = (n: number) => plural(n, 'día')
const stores = (n: number) => plural(n, 'tienda')
/** "of the" before a count that may be one. */
const ofThe = (n: number, one: string, many: string) => (n === 1 ? `de ${one}` : `de ${int(n)} ${many}`)

const orderStatuses = {
  Draft: 'Borrador',
  Approved: 'Aprobada',
  PartiallyReceived: 'Parcialmente recibida',
  Received: 'Recibida',
  Cancelled: 'Cancelada',
}

/** Every text the app writes, in the Spanish of a Mexican ERP. The words of the trade are in the glossary of the README. */
export const es: Messages = {
  language: 'Idioma',

  common: {
    wholeChain: 'Toda la cadena',
    distributionCenter: 'el CEDIS',
    all: 'Todos',
    allFeminine: 'Todas',
    total: 'Total',
    none: 'Ninguna',
    close: 'Cerrar',
    cancel: 'Cancelar',
    done: 'Listo',
    goBack: 'Regresar',
    remove: 'Quitar',
    removeItem: (sku) => `Quitar ${sku}`,
    tryAgain: 'Reintentar',
    saving: 'Guardando…',
    drafting: 'Creando…',
    clearFilters: 'Limpiar filtros',
    noPage: (page) => `No existe la página ${page}`,
    pageCount: (n) => `La lista tiene ${plural(n, 'página')}.`,
    firstPage: 'Ir a la primera página',
    noProductMatches: 'Ningún producto coincide',
    discontinued: 'descontinuado',
    chooseBranch: 'Elige una sucursal',
    branchNumber: (id) => `sucursal ${id}`,
    quantityOf: (sku) => `Cantidad de ${sku}`,
    lines,
    units,
    days,
    dayRange: (from, to) => `${from} al ${to}`,
  },

  table: {
    rows: (n) => plural(n, 'fila'),
    rowsOf: (n, total) => `${int(n)} de ${plural(total, 'fila')}`,
    matching: (n) => `${plural(n, 'fila')} con estos filtros`,
    firstOf: (n, total) => `Se muestran ${int(n)} de ${int(total)}.`,
    filterAndSort: (n) => `Filtrar y ordenar${n > 0 ? ` (${n})` : ''}`,
    panelTitle: 'Filtrar y ordenar',
    sortBy: 'Ordenar por',
    usualOrder: 'Orden habitual',
    direction: 'Dirección',
    ascending: 'Ascendente',
    descending: 'Descendente',
    seeRows: (n) => `Ver ${plural(n, 'fila')}`,
    filterBy: (column) => `Filtrar ${column}`,
    any: 'Todo',
    chosen: (n) => `${n} opciones`,
    from: 'Desde',
    to: 'Hasta',
    numberHint: 'Parte del número, o bien >100, <=5, 10..20',
    unreadableNumber: 'Escribe un número, >100, <=5 o 10..20',
    unreadable: 'Este filtro no se puede leer. Cámbialo o límpialo.',
    noneTitle: 'Ninguna fila cumple los filtros',
    none: 'Cambia alguno o límpialos todos.',
    shownTotal: 'Total de lo que se ve',
    hiddenIncluded: (n) => `Los filtros ocultan ${lines(n)}. ${n === 1 ? 'También va' : 'También van'} en el documento con las demás.`,
    hiddenSaved: (n) => `Los filtros ocultan ${lines(n)}. ${n === 1 ? 'También cuenta en el total y se guarda' : 'También cuentan en el total y se guardan'} con las demás.`,
    hiddenReceived: (n) =>
      `Los filtros ocultan ${lines(n)}. ${n === 1 ? 'También cuenta en el total y se recibe' : 'También cuentan en el total y se reciben'} con las demás, y “Poner todo en 0” ${n === 1 ? 'la' : 'las'} cambia.`,
  },

  fields: {
    branch: 'Sucursal',
    product: 'Producto',
    supplier: 'Proveedor',
    line: 'Línea',
    supplierOption: (name, origin, leadDays) => `${name} (${origin}, ${leadDays} días)`,
    class: 'Clase',
    status: 'Estatus',
    type: 'Tipo',
    lines: 'Líneas',
    units: 'Unidades',
    value: 'Valor',
    unitCost: 'Costo unitario',
    quantity: 'Cantidad',
    onHand: 'Existencia',
    inTransit: 'En tránsito',
    onOrder: 'Por recibir',
    target: 'Ideal',
    suggested: 'Sugerido',
    origin: 'Origen',
    leadTime: 'Tiempo de entrega',
    inventoryValue: 'Valor del inventario',
    stockouts: 'En desabasto',
    order: 'Orden',
  },

  countries: { CN: 'China', MX: 'México', US: 'Estados Unidos' },

  roles: {
    names: { Viewer: 'Consulta', Buyer: 'Compras', Warehouse: 'Almacén', Manager: 'Gerente' },
    summary: {
      Viewer: 'Ve todas las pantallas, sin cambiar nada.',
      Buyer: 'Calcula el plan, prepara órdenes de compra y solicita traspasos.',
      Warehouse: 'Registra movimientos, envía y recibe traspasos y recibe órdenes.',
      Manager: 'Hace todo y es el único que aprueba o cancela órdenes.',
    },
  },

  login: {
    title: 'Inicia sesión',
    tagline: 'Compras e inventario para una cadena de refacciones para camión.',
    returning: 'Inicia sesión para volver a la página en la que estabas.',
    userName: 'Usuario',
    password: 'Contraseña',
    submit: 'Entrar',
    submitting: 'Entrando…',
    demoTitle: 'Cuentas de demostración',
    demoHelp: 'Elige un rol para entrar con un clic. Todos los datos son ficticios.',
    checking: 'Verificando tu sesión',
    wrongTitle: 'El usuario o la contraseña no son correctos.',
    wrongHint: 'Revísalos e intenta de nuevo.',
    limitTitle: 'Demasiados intentos.',
    limitHint: 'Espera un minuto antes de intentar de nuevo.',
    failedTitle: 'No se pudo iniciar sesión.',
    failedHint: 'Intenta de nuevo.',
  },

  demo: {
    reset: (time) => `Prueba lo que quieras: cada día a las ${time} los datos regresan a como estaban.`,
    resetShort: (time) => `Datos de demostración. Regresan a su inicio cada día a las ${time}.`,
    wakingTitle: 'Despertando la demo',
    waking: 'La base de datos duerme cuando nadie la usa. Tarda cerca de un minuto en arrancar y después esta página continúa sola.',
    wakingSlow: 'Está tardando más de lo normal. Puedes dejar esta página abierta o volver más tarde.',
    monthTitle: 'La demo está en pausa hasta el próximo mes',
    month: 'Funciona con un plan gratuito de tiempo limitado al mes, y el de este mes ya se agotó. Regresa el primer día del próximo mes.',
    tryAgain: 'Reintentar',
  },

  shell: {
    skip: 'Ir al contenido',
    menu: 'Menú',
    modules: 'Módulos',
    groups: { purchasing: 'Compras', inventory: 'Inventario', analysis: 'Análisis', catalog: 'Catálogo' },
    pages: {
      overview: 'Resumen',
      buying: 'Qué comprar',
      orders: 'Órdenes de compra',
      stock: 'Existencias',
      movements: 'Movimientos',
      transfers: 'Traspasos',
      abc: 'Clasificación ABC',
      products: 'Productos',
      suppliers: 'Proveedores',
      branches: 'Sucursales',
    },
    findProduct: 'Buscar productos por SKU o nombre',
    findProductHint: 'Busca un producto',
    findProductNote: 'Abre el producto.',
    theme: 'Tema',
    themes: { system: 'Sistema', light: 'Claro', dark: 'Oscuro' },
    signOut: 'Cerrar sesión',
    signOutFailed: (reason) => `No se pudo cerrar la sesión: ${reason}.`,
    notFoundTitle: 'Página no encontrada',
    notFound: (link) => <>No hay nada en esta dirección. {link('Ir al resumen')}</>,
  },

  ui: {
    pages: 'Páginas',
    pageRange: (first, last, total) => `${int(first)} a ${int(last)} de ${int(total)}`,
    previous: 'Anterior',
    next: 'Siguiente',
    products: 'Productos',
    searching: 'Buscando…',
    searchFailed: (reason) => `La búsqueda falló: ${reason}.`,
    noMatch: (text) => `Ningún producto coincide con “${text}”. Busca por el inicio del SKU o parte del nombre.`,
    moreMatches: (n) => (n === 1 ? 'Hay 1 coincidencia más.' : `Hay ${int(n)} coincidencias más.`),
    unsavedDialog: 'Lo que escribiste no se ha guardado y se perderá.',
    keepWriting: 'Seguir escribiendo',
    discard: 'Descartar',
    leaveTitle: '¿Salir sin guardar?',
    unsavedPage: 'Lo que escribiste en esta página no se ha guardado y se perderá.',
    stay: 'Quedarme en la página',
    leave: 'Salir sin guardar',
  },

  problems: {
    unknown: 'Algo salió mal en esta página',
    noAnswer: { title: 'El servidor no respondió', detail: 'Revisa tu conexión e intenta de nuevo.' },
    forbiddenHelp: 'Entra con una cuenta cuyo rol lo permita o pídeselo a un gerente.',
    traceId: 'ID de rastreo',
    status: (status) => `El servidor respondió con un error (${status})`,
    statuses: {
      400: 'El servidor no aceptó estos datos',
      401: 'Tu sesión terminó',
      403: 'Tu rol no permite hacer esto',
      404: 'No se encontró',
      409: 'No se puede hacer en la situación actual',
      412: 'Alguien más lo modificó',
      422: 'El servidor no aceptó estos datos',
      429: 'Demasiadas solicitudes. Espera un minuto e intenta de nuevo',
      500: 'Ocurrió un error en el servidor',
    },
    codes: {
      unreadableAnswer: { title: 'El servidor envió una respuesta que esta página no puede leer', detail: () => '' },
      crossOrigin: { title: 'Solicitud rechazada', detail: () => 'Los cambios solo se aceptan desde el sitio de la aplicación.' },
      notSignedIn: { title: 'Tu sesión terminó', detail: () => 'Inicia sesión de nuevo.' },
      signInFailed: { title: 'No se pudo iniciar sesión', detail: () => 'El usuario o la contraseña no son correctos.' },
      tooManySignIns: { title: 'Demasiados intentos de inicio de sesión', detail: ({ seconds }) => `Intenta de nuevo en ${plural(seconds ?? 60, 'segundo')}.` },
      branchNotFound: { title: 'Sucursal no encontrada', detail: ({ id }) => (id === undefined ? 'La sucursal no existe.' : `No existe una sucursal con el id ${id}.`) },
      zoneNotFound: { title: 'Zona no encontrada', detail: ({ id }) => `No existe una zona con el id ${id}.` },
      productNotFound: { title: 'Producto no encontrado', detail: ({ id }) => `No existe un producto con el id ${id}.` },
      noDistributionCenter: { title: 'No hay CEDIS', detail: () => 'Las órdenes de compra se sugieren para el CEDIS y la cadena no tiene uno.' },
      purchaseTargetNotFound: { title: 'Cálculo no encontrado', detail: () => 'Este producto no tiene un ideal calculado en esta sucursal. Primero calcula el plan.' },
      insufficientStock: { title: 'Existencia insuficiente', detail: () => 'Una línea dejaría la existencia por debajo de cero, así que no se registró nada.' },
      movementBeforeLatest: { title: 'Movimiento fuera de orden', detail: () => 'Un producto ya tiene un movimiento posterior en esta sucursal.' },
      movementInFuture: { title: 'Fecha de movimiento no válida', detail: () => 'Un movimiento no puede tener una fecha futura.' },
      movementBeforeProduct: { title: 'Fecha de movimiento no válida', detail: () => 'El movimiento es anterior al alta de uno de sus productos.' },
      invalidInventoryRequest: { title: 'Solicitud no válida', detail: () => 'Revisa la sucursal, el tipo y las cantidades.' },
      unknownBranch: { title: 'Sucursal desconocida', detail: () => 'La sucursal no existe.' },
      unknownProduct: { title: 'Producto desconocido', detail: () => 'Uno de los productos no existe.' },
      transferNotFound: { title: 'Traspaso no encontrado', detail: ({ id }) => (id === undefined ? 'El traspaso no existe.' : `No existe un traspaso con el id ${id}.`) },
      transferChanged: { title: 'El traspaso cambió', detail: () => 'Alguien lo modificó después de que lo abriste.' },
      transferStatus: { title: 'El traspaso ya no lo permite', detail: () => 'Su estatus cambió. Revísalo antes de continuar.' },
      transferNotSuggested: {
        title: 'No se pudo sugerir el traspaso',
        detail: () => 'Hay otra sugerencia en proceso o la cadena no tiene CEDIS. Intenta de nuevo en un momento.',
      },
      versionRequired: { title: 'Falta la versión del documento', detail: () => 'Vuelve a cargar la página y repite la acción.' },
      invalidVersion: { title: 'La versión del documento no es válida', detail: () => 'Vuelve a cargar la página y repite la acción.' },
      purchaseOrderNotFound: { title: 'Orden de compra no encontrada', detail: ({ id }) => `No existe una orden de compra con el id ${id}.` },
      purchaseOrderChanged: { title: 'La orden de compra cambió', detail: ({ id }) => `Alguien modificó la PO-${id} después de que la abriste.` },
      purchaseOrderStatus: {
        title: 'La orden ya no lo permite',
        detail: ({ id, status }) => `La PO-${id} está ${(orderStatuses[status as keyof typeof orderStatuses] ?? 'en otro estatus').toLowerCase().replace('borrador', 'en borrador')}.`,
      },
      purchaseOrderWithoutLines: { title: 'La orden de compra no tiene líneas', detail: ({ id }) => `Agrega líneas a la PO-${id} antes de aprobarla.` },
      receiptExceedsPending: { title: 'La recepción es mayor que lo pendiente', detail: () => 'No se recibió nada.' },
      unknown_sort: { title: 'La lista no se puede ordenar así', detail: () => 'La dirección pide una columna que esta lista no tiene. Haz clic en un encabezado para ordenar.' },
      unknown_filter: { title: 'La lista no tiene ese filtro', detail: () => 'La dirección filtra por una columna que esta lista no tiene. Limpia los filtros e intenta de nuevo.' },
      invalid_filter: { title: 'Un filtro no se puede leer', detail: () => 'Revisa lo que está escrito bajo los encabezados o limpia los filtros.' },
      databaseWaking: { title: 'La demo todavía está despertando', detail: () => 'No se guardó nada. Intenta de nuevo en un minuto.' },
      databaseMonthUsedUp: { title: 'La demo está en pausa hasta el próximo mes', detail: () => 'Agotó su tiempo gratuito. Regresa el primer día del mes.' },
      outcomeUnknown: { title: 'Se perdió la conexión al guardar', detail: () => 'El cambio pudo guardarse o no. Recarga la página y revisa antes de repetirlo.' },
      tooManyRequests: { title: 'Demasiadas solicitudes', detail: ({ seconds }) => `Intenta de nuevo en ${plural(seconds ?? 60, 'segundo')}.` },
      tooManyChangesToday: { title: 'Demasiados cambios en un día', detail: ({ hours }) => `La demo limita cuánto puede cambiar una misma conexión. Intenta de nuevo en ${plural(hours ?? 24, 'hora')}.` },
      demoDocumentsFull: { title: 'La demo está llena por hoy', detail: ({ max }) => `Los visitantes ya crearon ${int(max ?? 0)} órdenes y traspasos. Los datos regresan a su inicio cada día.` },
      demoMovementsFull: { title: 'La demo está llena por hoy', detail: ({ max }) => `Los visitantes ya registraron ${int(max ?? 0)} movimientos. Los datos regresan a su inicio cada día.` },
    },
    fields: {
      unknownProduct: ({ productId }) => `El producto ${productId} no existe.`,
      wrongSupplier: ({ productId }) => `El proveedor de la orden no vende el producto ${productId}.`,
      discontinued: ({ productId }) => `El producto ${productId} está descontinuado.`,
      notOnOrder: ({ productId }) => `El producto ${productId} no está en la orden.`,
      exceedsPending: ({ productId, qty }) => `Del producto ${productId} solo hay ${plural(qty ?? 0, 'unidad pendiente', 'unidades pendientes')}.`,
      repeatedProduct: ({ productId }) => `El producto ${productId} está en más de una línea.`,
      unknownSupplier: () => 'El proveedor no existe.',
      unknownBranch: () => 'La sucursal no existe.',
      endBeforeStart: () => 'El último día no puede ser anterior al primero.',
      unknownOption: () => 'Uno de los filtros tiene un valor desconocido.',
      branchOrZone: () => 'Elige una sucursal o una zona, no ambas.',
      demoTooManyLines: ({ max }) => `La demo acepta como máximo ${lines(max ?? 0)} en un documento.`,
    },
  },

  overview: {
    asOf: (day) => `Ventas hasta el ${day}, el último día con ventas. Existencias y órdenes al momento.`,
    loading: 'Cargando el resumen',
    noSalesTitle: 'Todavía no hay ventas',
    noSales: 'Las cifras aparecerán aquí cuando se registre la primera venta.',
    skusInStock: 'SKU con existencia',
    openStockouts: 'En desabasto',
    salesDays: (n) => `Ventas a costo, ${n} días`,
    plan: 'Plan de compras',
    dailySales: 'Ventas diarias',
    ordersByStatus: 'Órdenes de compra por estatus',
    calculatedAsOf: (day) => `Calculado al ${day}.`,
    toBuy: 'Por comprar a proveedores',
    openBuying: 'Ver qué comprar',
    toRequest: 'Por solicitar al CEDIS',
    openRequests: 'Ver las solicitudes',
    openEveryBranch: 'Ver todas las sucursales',
    newerSales: 'Hay ventas más recientes que este plan. Recalcúlalo antes de pedir.',
    noOrders: 'Todavía no hay órdenes de compra. Los borradores aparecerán aquí cuando los crees desde Qué comprar.',
    orders: 'Órdenes',
    noSalesInPeriod: (n) => `Sin ventas en los últimos ${n} días. El CEDIS surte a las tiendas y no vende.`,
    measure: 'Medida',
    valueAtCost: 'Valor a costo',
    day: 'Día',
    weekAverage: 'Promedio de 7 días',
    weekAverageOf: (value) => `Promedio de 7 días: ${value}`,
    showChart: 'Ver gráfica',
    showTable: 'Ver tabla',
    salesTable: 'Ventas de cada día',
    chartLabel: (from, to) => `Ventas diarias del ${from} al ${to}. Usa las flechas izquierda y derecha para leer cada día.`,
  },

  plan: {
    recalculate: 'Recalcular el plan',
    calculate: (day) => `Calcular el plan al ${day}`,
    calculating: 'Calculando…',
    step: (n, total, name) => `Paso ${n} de ${total}: ${name}`,
    steps: { abc: 'clasificar los productos (ABC)', targets: 'calcular los ideales' },
    result: (rows, day, suggested) => `${plural(rows, 'ideal calculado', 'ideales calculados')} al ${day}, ${int(suggested)} con sugerencia.`,
    noneTitle: 'Todavía no hay un plan de compras',
    none: 'El plan compara lo que cada sucursal va a vender con su existencia y lo que viene en camino. Necesita dos cálculos: primero clasifica los productos por ventas (ABC) y luego obtiene el ideal de cada producto en cada sucursal.',
    noneForRole: (role) => `Lo puede calcular Compras o un gerente. Con tu rol (${role}) podrás consultarlo después.`,
    old: 'Anterior',
    oldHelp: 'Se calculó antes de que cambiaran la existencia, los traspasos o las órdenes',
    canRecalculate: 'Recalcula el plan para actualizarlas.',
    cannotRecalculate: 'Compras o un gerente pueden recalcular el plan.',
  },

  buying: {
    title: 'Qué comprar',
    forStore: (store, dc) => `${store} no compra: estas son las cantidades por solicitar a ${dc}.`,
    forDc: (dc) => `${dc} compra para todas las tiendas. Sus sugerencias se convierten en órdenes de compra.`,
    forChain: 'Todas las sucursales. Las líneas del CEDIS son compras; las de las tiendas son solicitudes de traspaso al CEDIS.',
    loading: 'Cargando el plan',
    noSalesTitle: 'Todavía no hay ventas',
    noSales: 'El plan se calcula con las ventas registradas y todavía no hay ninguna.',
    onlySuggested: 'Solo con sugerencia',
    draftOrders: 'Generar órdenes de compra',
    draftAllOrders: 'Generar órdenes de todo el plan',
    outdated: (n) => (
      <>
        <strong>Después de calcular este plan cambiaron la existencia, los traspasos o las órdenes {ofThe(n, 'un producto', 'productos')}.</strong> Las cifras de
        abajo son de antes del cambio; las líneas afectadas dicen “Anterior”.
      </>
    ),
    list: 'Ideales de compra',
    toBuy: (value, n) => (
      <>
        <strong>{value}</strong> por comprar en {lines(n)}.
      </>
    ),
    toRequest: (value, n) => (
      <>
        <strong>{value}</strong> por solicitar en {lines(n)}.
      </>
    ),
    planOf: (day) => `Plan al ${day}.`,
    filteredTotals: 'Solo se suman las filas filtradas.',
    loadingTargets: 'Cargando los ideales',
    noneTitle: 'Ninguna línea coincide',
    nothingToOrder: 'La existencia y lo que viene en camino cubren todos los ideales, así que no hay nada que pedir.',
    noneSuggested: 'Solo se muestran las líneas con sugerencia. Puede haber otras que coincidan.',
    showAll: 'Ver todos los ideales',
    whyOrder: 'Por qué esta compra',
    whyRequest: 'Por qué esta solicitud',
    demand: 'Demanda diaria',
    leadDays: 'Días de entrega',
    safety: 'Seguridad',
    reorderAt: 'Reorden',
    targetOfDc: 'Ideal de compra',
    stockToTarget: 'Avance al ideal',
    level: (onHand, coming, missing, target, reorder) =>
      `Existencia de ${int(onHand)}, ${int(coming)} en camino, faltan ${int(missing)} para el ideal de ${int(target)}; punto de reorden en ${int(reorder)}`,
  },

  drafts: {
    title: (dc) => `Generar órdenes de compra para ${dc}`,
    doneTitle: 'Órdenes de compra generadas',
    counting: 'Contando las líneas',
    nothing: (dc) => `El plan no tiene nada que comprar para ${dc}.`,
    question: (n, value) => (
      <>
        Se crearán órdenes en borrador, una por proveedor, con <strong>{plural(n, 'línea sugerida', 'líneas sugeridas')}</strong> por <strong>{value}</strong>, al
        costo actual de los productos.
      </>
    ),
    outdated: (n) => (
      <>
        <strong>Después de calcular el plan cambiaron la existencia, los traspasos o las órdenes {ofThe(n, 'un producto', 'productos')}.</strong> Recalcúlalo primero
        para que las cantidades tomen en cuenta el cambio.
      </>
    ),
    always: 'Siempre se toman todas las sugerencias del CEDIS.',
    filterIgnored: 'Los filtros de la lista no aplican: también se piden las líneas que ahora no ves.',
    skipping: 'Se omiten los productos que ya están en un borrador abierto, para no pedir dos veces lo mismo.',
    notSent: 'No se envía nada a los proveedores. Un gerente aprueba o cancela cada borrador.',
    submit: 'Generar los borradores',
    noNewLines: 'No hay líneas nuevas: todas las sugerencias ya estaban en un borrador abierto.',
    created: (created, extended, n) =>
      `${plural(created, 'orden creada', 'órdenes creadas')}${extended > 0 ? ` y ${plural(extended, 'borrador ampliado', 'borradores ampliados')}` : ''} con ${lines(n)}.`,
    skipped: (n) => `${n === 1 ? 'Se omitió' : 'Se omitieron'} ${lines(n)} porque el producto ya está en un borrador abierto.`,
    table: 'Órdenes generadas',
    addedToDraft: 'se agregó a un borrador abierto',
    open: 'Ver los borradores en Órdenes de compra',
    afterwards: 'La lista seguirá mostrando estas sugerencias hasta que recalcules el plan. El nuevo plan cuenta los borradores como por recibir.',
  },

  calculation: {
    loading: 'Cargando el cálculo',
    run: (run, calculated, asOf) => `${run === null ? 'C' : `Corrida ${run}, c`}alculado el ${calculated} con datos al ${asOf}.`,
    nothing: 'No hay nada que pedir: la existencia cubre el ideal.',
    buy: (n, supplier) => `Compra ${units(n)} a ${supplier}`,
    request: (n) => `Solicita ${units(n)} al CEDIS`,
    worth: (value, each) => (
      <>
        <strong>{value}</strong> a {each} cada una
      </>
    ),
    onHand: (n) => `${int(n)} en existencia`,
    onTheWay: (n) => `${int(n)} en camino`,
    missing: (n) => (n === 1 ? 'falta 1' : `faltan ${int(n)}`),
    reorderAt: (n) => `punto de reorden: ${int(n)}`,
    old: () => (
      <>
        <strong>Esta sugerencia es anterior a los últimos cambios.</strong> Después de calcularla cambió lo siguiente:
      </>
    ),
    thenAndNow: (figure, then, now) => `${figure}: antes ${int(then)}, ahora ${int(now)}`,
    openTransfers: 'En traspasos abiertos hacia aquí',
    openOrders: 'En órdenes de compra abiertas',
    aDay: (value) => `${value} al día`,
    perDay: 'Al día',
    dayKinds: { counted: 'Contado', stockout: 'En desabasto', capped: 'Con tope', 'before-launch': 'Antes del alta' },
    demandTitle: 'Demanda promedio',
    demand: (from, to) => `Ventas del ${from} al ${to}. Un día sin producto en el anaquel no dice nada de la demanda, así que no se cuenta.`,
    windowDays: 'Días del periodo',
    beforeLaunch: 'Antes del alta del producto',
    outOfStock: (ranges) => (ranges ? `En desabasto (${ranges})` : 'En desabasto'),
    countedDays: 'Días contados',
    nothingSold: 'No hubo ventas en los días contados.',
    unitsSold: 'Unidades vendidas en esos días',
    aboveCap: (cap) => `Por encima del tope de ${units(cap)} al día`,
    averagePerDay: 'Promedio al día',
    cap: (percentile, spikes) =>
      `El tope es ${percentile === null ? 'un percentil alto' : `el percentil ${percentile}`} de los días con ventas, para que un solo pedido de flotilla no suba el promedio: ${spikes.map((spike) => `el ${spike.day} se vendieron ${int(spike.units)}`).join(', ')}.`,
    trend: 'Tendencia',
    recentDays: (n) => (n === null ? 'Días recientes, al día' : `Últimos ${n} días, al día`),
    olderDays: (n) => (n === null ? 'Días anteriores, al día' : `Los ${n} días anteriores, al día`),
    recentOverOlder: 'Recientes entre anteriores',
    trendFactor: 'Factor de tendencia',
    forecastPerDay: 'Pronóstico al día',
    trendReasons: {
      tooFewDays: 'No se aplicó: uno de los dos periodos tiene menos de 14 días contados.',
      tooFewUnits: (needed, sold) => `No se aplicó: la tendencia necesita ${needed ?? 'más'} unidades en el periodo y hay ${sold}.`,
      nothingOlder: 'No se aplicó: no hubo ventas en el periodo anterior para comparar.',
      atFloor: (floor) => `La demanda bajó más, pero una baja cuenta como mínimo ${floor}.`,
      atCeiling: (ceiling) => `La demanda subió más, pero un alza cuenta como máximo ${ceiling}.`,
      steady: 'La demanda está estable.',
      falling: 'La demanda va a la baja.',
      rising: 'La demanda va al alza.',
    },
    storesDemandTitle: 'Demanda de sus tiendas',
    storesDemand: (n, from, to) =>
      `El CEDIS no vende, así que su demanda es la de ${n === 1 ? 'la tienda' : `las ${int(n)} tiendas`} que surte, medida del ${from} al ${to} sin los días en desabasto. Abre una tienda para ver su propio cálculo.`,
    noStoreDemand: 'Ninguna tienda tuvo demanda.',
    store: 'Tienda',
    days: 'Días',
    share: '% del total',
    quietStores: (n) => (n === 1 ? '1 tienda más no tuvo demanda.' : `Otras ${stores(n)} no tuvieron demanda.`),
    swingTitle: 'Variación diaria combinada',
    swing:
      'Es raro que las tiendas tengan su pico el mismo día, así que sus variaciones se compensan en parte. La desviación combinada es la raíz cuadrada de la suma de las varianzas de las tiendas.',
    ifTogether: 'Si todas tuvieran su pico a la vez',
    pooledDeviation: 'Desviación estándar combinada',
    coverTitle: 'Días por cubrir',
    deliversIn: (supplier, origin) => `${supplier} (${origin}) entrega en`,
    untilReview: 'Hasta la siguiente revisión',
    lastDays: 'Días que debe durar este pedido',
    safetyTitle: 'Inventario de seguridad',
    noClass: (applied) => `Todavía no tiene clase ABC, así que se usa la clase ${applied}.`,
    classUsed: (applied, ofChain) => `Clase ${applied}${ofChain ? ', según las ventas de todas las tiendas juntas' : ''}.`,
    serviceLevel: (level) => `Busca evitar el desabasto el ${level} del tiempo.`,
    safetyFactor: 'Factor de seguridad de la clase',
    deviation: 'Desviación estándar de la demanda diaria',
    rootOfDays: (n) => `Raíz cuadrada de ${days(n)}`,
    roundedUp: (value) => `${value}, redondeado hacia arriba`,
    targetTitle: (ofDc) => (ofDc ? 'Ideal de compra' : 'Ideal'),
    reorderPoint: (deliveryDays, n) => `Punto de reorden: la misma suma, solo con ${deliveryDays === 1 ? 'el día' : `los ${days(deliveryDays)}`} de entrega: ${units(n)}.`,
    suggestedOrder: 'Compra sugerida',
    suggestedRequest: 'Solicitud sugerida',
    belowZero: 'Menor que cero, así que nada',
    unitsToOrder: 'Unidades por pedir',
    storesStock: 'La existencia de las tiendas es de ellas y no se resta aquí.',
  },

  orders: {
    title: 'Órdenes de compra',
    statuses: orderStatuses,
    deliveredTo: (store, dc) => `Órdenes que se entregan en ${store}. Los proveedores normalmente entregan en ${dc}.`,
    newestFirst: 'Las más recientes primero.',
    newDraft: 'Nuevo borrador',
    loading: 'Cargando las órdenes',
    noneAt: (branch) => `Ninguna orden se entrega en ${branch}.`,
    showAll: 'Ver todas las órdenes',
    noneTitle: 'Todavía no hay órdenes de compra',
    none: (link, canDraft) => (
      <>
        {link('Qué comprar')} convierte sus sugerencias en borradores, uno por proveedor.{canDraft && ' También puedes hacer un borrador a mano.'}
      </>
    ),
    deliverTo: 'Entregar en',
    created: 'Creada',
    createdBy: 'Creada por',
    approvedBy: 'Aprobada por',
    expected: 'Entrega prevista',
    received: 'Recibidas',
    notRecorded: 'Sin registro',
    nobodyYet: 'Nadie todavía',
    noDate: 'Sin fecha',

    newTitle: 'Nueva orden de compra',
    newHelp: 'Se guarda como borrador. No se envía nada al proveedor.',
    cannotDraftTitle: 'Tu rol no puede crear órdenes',
    cannotDraft: (role) => `Los borradores los hace Compras o un gerente. Con tu rol (${role}) puedes consultarlos.`,
    loadingBranches: 'Cargando las sucursales',
    chooseSupplier: 'Elige un proveedor',
    expectedOptional: 'Entrega prevista (opcional)',
    oneSupplier: 'Una orden es de un solo proveedor: quita las líneas para elegir otro.',
    supplierFirstTitle: 'Primero elige el proveedor',
    supplierFirst: 'La orden solo puede tener productos que vende ese proveedor.',
    saveDraft: 'Guardar borrador',

    loadingOne: (id) => `Cargando la PO-${id}`,
    supplierToBranch: 'para',
    cancelOrder: 'Cancelar orden',
    editLines: 'Editar líneas',
    approve: 'Aprobar',
    receiveGoods: 'Recibir mercancía',
    orderValue: 'Valor de la orden',
    unitsOrdered: 'Unidades pedidas',
    unitsReceived: 'Unidades recibidas',
    unitsPending: 'Unidades pendientes',
    whatArrived: 'Lo que llegó',
    editTitle: 'Editar las líneas',
    discardChanges: 'Descartar cambios',
    saveLines: 'Guardar líneas',
    receiveHelp: 'Cada línea empieza con lo pendiente. Cambia las que llegaron incompletas y escribe 0 donde no llegó nada.',
    allToZero: 'Poner todo en 0',
    discard: 'Descartar',
    receiveUnits: (n) => `Recibir ${units(n)}`,
    confirmTitle: {
      approve: (id) => `¿Aprobar la PO-${id}?`,
      cancel: (id) => `¿Cancelar la PO-${id}?`,
      receive: (id) => `¿Recibir la mercancía de la PO-${id}?`,
    },
    confirm: { approve: 'Aprobar la orden', cancel: 'Cancelar la orden', receive: 'Recibir la mercancía' },
    working: 'Procesando…',
    approveQuestion: (n, value, supplier) => (
      <>
        Vas a aprobar la orden completa a {supplier}, con {lines(n)} por <strong>{value}</strong>. Después ya no se podrá editar.
      </>
    ),
    cancelQuestion: (n) =>
      `La orden se queda en la lista como cancelada y no se puede reabrir. ${n === 1 ? 'Su unidad dejará' : `Sus ${units(n)} dejarán`} de contar como por recibir en el siguiente plan.`,
    receiveQuestion: (n, onLines, branch, pending) => (
      <>
        {n === 1 ? 'Se sumará' : 'Se sumarán'} <strong>{units(n)}</strong> en {lines(onLines)} a la existencia de {branch}.{' '}
        {pending > 0 ? `${pending === 1 ? 'Queda' : 'Quedan'} ${plural(pending, 'unidad pendiente', 'unidades pendientes')}.` : 'Con esto se completa la orden.'} Una
        recepción no se puede deshacer.
      </>
    ),
    linesSaved: (n, value) => `Se guardaron las líneas: ${lines(n)}, ${value}.`,
    receivedNow: (n, status) => `${n === 1 ? 'Se recibió' : 'Se recibieron'} ${units(n)}. La orden ahora está ${status.toLowerCase()}.`,
    approved: 'Orden aprobada.',
    cancelled: 'Orden cancelada.',
    noLines: 'Esta orden no tiene líneas.',
    ordered: 'Pedidas',
    pending: 'Pendientes',
    receivedBefore: 'Ya recibidas',
    arrivedNow: 'Llegaron',
    unitsArrived: (sku) => `Unidades de ${sku} que llegaron`,

    overtakenTitle: 'Alguien más modificó esta orden',
    overtakenOpen: 'La orden se volvió a cargar y lo que escribiste sigue aquí. Compáralo con el cambio y luego guarda.',
    overtakenClosed: (status) => `La orden ahora está ${status.toLowerCase()}, así que lo que escribiste ya no se puede guardar.`,
    overtakenIdle: 'No se hizo nada. La orden se volvió a cargar: revísala antes de repetir la acción.',
    moreChanges: (n) => `Y ${plural(n, 'cambio más', 'cambios más')}.`,
    dismiss: 'Entendido',
    changes: {
      status: (from, to) => `Su estatus pasó de ${from.toLowerCase()} a ${to.toLowerCase()}.`,
      added: (sku, n) => `Se agregó ${sku} con ${units(n)}.`,
      quantity: (sku, from, to) => `${sku} pasó de ${int(from)} a ${units(to)}.`,
      cost: (sku, from, to) => `${sku} pasó de ${from} a ${to} por unidad.`,
      received: (sku, n) => `${n === 1 ? 'Se recibió' : 'Se recibieron'} ${units(n)} de ${sku}.`,
      removed: (sku) => `Se quitó ${sku}.`,
    },

    addProduct: 'Agregar un producto',
    addProductOf: 'Agregar un producto de este proveedor',
    addProductHint: 'SKU o parte del nombre',
    addProductNote: 'Agrega una línea a la orden.',
    alreadyOnOrder: 'ya está en la orden',
    noLongerSold: 'ya no se vende',
    noLinesYet: 'Todavía no hay líneas. Busca un producto arriba para agregar la primera.',
    unitsOf: (sku) => `Unidades de ${sku}`,
    unitCostOf: (sku) => `Costo unitario de ${sku}`,
    removedOnSave: 'Se quitará al guardar',
    keep: 'Conservar',
    keepItem: (sku) => `Conservar ${sku}`,
    qtyError: 'Escribe un número entero de 1 a 1,000,000.',
    costError: 'Escribe un costo de 0 o más, con hasta 4 decimales.',
    arrivedError: 'Escribe un número entero, o 0 si no llegó nada.',
    onlyPending: (n) => (n === 1 ? 'Solo hay 1 pendiente.' : `Solo hay ${int(n)} pendientes.`),

    history: 'Historial',
    events: { Created: 'Creada', Edited: 'Editada', Approved: 'Aprobada', Received: 'Recibida', Cancelled: 'Cancelada' },
    by: (user) => (user ? `por ${user}` : 'por un usuario que no quedó registrado'),
    dateNotRecorded: 'Fecha sin registro',
    expectedOn: (day) => `Entrega prevista: ${day}.`,
    noExpectedDate: 'Sin fecha de entrega: al aprobarla se calcula con el tiempo de entrega del proveedor.',
    receiptSize: (n, onLines) => `${units(n)} en ${lines(onLines)}`,
    linesReceived: 'Líneas recibidas',
    next: {
      draft: 'En espera de que un gerente la apruebe.',
      emptyDraft: 'Todavía no tiene líneas, así que no se puede aprobar.',
      approved: 'En espera de la mercancía. La recibe Almacén o un gerente.',
      partiallyReceived: 'Llegó una parte de la mercancía. El resto sigue pendiente.',
      received: 'Completa: llegó todo lo pedido.',
      cancelled: 'Cancelada. Ya no se puede hacer nada con ella.',
    },
  },

  stock: {
    title: 'Existencias',
    atBranch: (branch) => `Existencias de ${branch}, valuadas al costo actual.`,
    chooseBranch: 'Las existencias se llevan por sucursal. Elige la que quieres ver.',
    loadingBranches: 'Cargando las sucursales',
    summary: (value, skus, out) => (
      <>
        La sucursal tiene <strong>{value}</strong> en {int(skus)} SKU; {int(out)} en desabasto.
      </>
    ),
    filtered: (value, skus) => (
      <>
        Las filas filtradas suman <strong>{value}</strong> en {int(skus)} SKU con existencia.
      </>
    ),
    atZero: 'También están en cero los productos descontinuados y los que nunca han tenido existencia aquí.',
    table: (branch) => `Existencias de ${branch}`,
    loading: 'Cargando las existencias',
    noneTitle: 'Esta sucursal no tiene existencias',
    none: 'Aquí todavía no se ha movido ningún producto.',
    lastChange: 'Último cambio',
  },

  movements: {
    title: 'Movimientos',
    types: { Receipt: 'Entrada', Sale: 'Venta', TransferOut: 'Salida por traspaso', TransferIn: 'Entrada por traspaso', Adjustment: 'Ajuste' },
    subtitle: (branch, from, to) =>
      `Todos los cambios de existencia en ${branch ?? 'todas las sucursales'}.${from && to ? ` Del ${from} al ${to}.` : ''}`,
    productNumber: (id) => `Producto ${id}`,
    anyProduct: 'Cualquier producto',
    goTo: 'Ir a',
    latest: 'Últimos 30 días',
    toLastSale: (day) => `30 días hasta la última venta (${day})`,
    pastYear: 'Último año',
    balanceNeedsAll: 'El saldo solo tiene sentido con todos los movimientos en orden de fecha. Quita los demás filtros y ordena por fecha para verlo.',
    showBalance: 'Ver el saldo',
    balanceOfBranch: 'El saldo es la existencia justo después de cada movimiento.',
    balanceByBranch: 'El saldo es la existencia en la sucursal de cada movimiento, justo después de él.',
    loading: 'Cargando los movimientos',
    noneTitle: 'Sin movimientos',
    noneBetween: (from, to) => `No hubo movimientos del ${from} al ${to} con estos filtros.`,
    none: 'Todavía no hay movimientos registrados.',
    openHint: 'Abre una fila para seguir ese producto y su saldo.',
    when: 'Fecha',
    reference: 'Referencia',
    balance: 'Saldo',

    post: 'Registrar movimiento',
    help: {
      Receipt: 'Mercancía que llegó sin orden de compra. Suma a la existencia.',
      Sale: 'Mercancía vendida. Resta de la existencia y cuenta como demanda.',
      Adjustment: 'Una corrección después de un conteo: 3 suma tres unidades y -3 las resta.',
    },
    referenceOptional: 'Referencia (opcional)',
    nothingPosted: 'No se registró nada: no hay existencia suficiente',
    posting: 'Registrando…',
    postShort: 'Registrar',
    postLines: (n) => `Registrar ${lines(n)}`,
    postedTitle: 'Movimiento registrado',
    posted: (n, branch, type) => `${n === 1 ? 'Se registró' : 'Se registraron'} ${lines(n)} en ${branch} como ${type.toLowerCase()}.`,
    postedTable: 'Líneas registradas',
    onHandNow: 'Existencia actual',
    seeInLedger: 'Ver en los movimientos',
  },

  lines: {
    after: 'Quedan',
    addProduct: 'Agregar un producto',
    addProductHint: 'Agrega un producto por SKU o nombre',
    addProductNote: 'Agrega una línea.',
    alreadyOnLine: 'ya está en una línea',
    limit: (n) => `Es el máximo por documento: ${n} líneas.`,
    onlyOnHand: (n) => `Solo hay ${int(n)} en existencia.`,
    wholeNumber: 'Usa un número entero.',
    notZero: 'La cantidad no puede ser cero.',
    positive: 'La cantidad debe ser positiva.',
    tooMany: 'Una línea admite 1,000,000 de unidades como máximo.',
    belowZero: (n) => `${lines(n)} ${n === 1 ? 'dejaría' : 'dejarían'} la existencia por debajo de cero, así que no se aplicó ninguna línea.`,
    shortage: (sku, onHand, branch, needed) => (
      <>
        {sku} tiene {int(onHand)} en existencia en {branch} y se necesitan {int(needed)}.
      </>
    ),
    moreLines: (n) => `Y ${plural(n, 'línea más', 'líneas más')}.`,
  },

  transfers: {
    title: 'Traspasos',
    statuses: { Draft: 'Borrador', InTransit: 'En tránsito', Received: 'Recibido', Cancelled: 'Cancelado' },
    ofBranch: (branch) => `Desde y hacia ${branch}.`,
    ofChain: 'Entre todas las sucursales.',
    new: 'Nuevo traspaso',
    request: 'Solicitar lo sugerido',
    loading: 'Cargando los traspasos',
    noneTitle: 'Todavía no hay traspasos',
    none: (dc) => `Una tienda pide mercancía a ${dc} con un traspaso.`,
    transfer: 'Traspaso',
    source: 'Origen',
    destination: 'Destino',
    toBranch: (branch) => `a ${branch}`,
    created: 'Creado',
    shipped: 'Enviado',
    received: 'Recibido',

    from: 'Origen',
    to: 'Destino',
    draftNote: 'Se guarda como borrador. La mercancía sale del origen cuando se envía el traspaso, y ahí se revisa la existencia.',
    saveDraft: 'Guardar borrador',
    saveDraftOf: (n) => `Guardar borrador de ${lines(n)}`,

    requestTitle: (dc) => `Solicitar mercancía a ${dc}`,
    nothingTitle: 'No hay nada que solicitar',
    draftedTitle: 'Traspaso creado en borrador',
    open: (code) => `Abrir ${code}`,
    store: 'Tienda',
    theStore: 'la tienda',
    chooseStore: 'Elige la tienda que necesita la mercancía.',
    readingPlan: 'Consultando el plan',
    noPlan: 'Todavía no hay un plan, así que no hay sugerencias. Compras o un gerente lo calculan en Qué comprar.',
    planSuggests: (day, n, value, store) => (
      <>
        El plan al {day} sugiere <strong>{lines(n)}</strong> por <strong>{value}</strong> para {store}.
      </>
    ),
    requestNotes: (dc) => [
      `Se crea un traspaso en borrador con todas ellas, sin importar los filtros de la lista. Nada sale de ${dc} hasta que se envíe.`,
      `Cada línea se limita a la existencia disponible en ${dc}.`,
      'No se vuelve a pedir lo que ya viene en otros traspasos.',
    ],
    draft: 'Crear el borrador',
    dcHasNone: (dc, store) => `${dc} no tiene nada de lo que todavía necesita ${store}.`,
    needsNothing: (store) => `${store} no necesita nada más: su existencia y los traspasos en camino cubren el plan.`,
    drafted: (n, qty, store) => `${lines(n)} con ${units(qty)} para ${store}.`,
    short: (n, qty, dc) =>
      `${n === 1 ? 'A 1 línea le' : `A ${lines(n)} les`} ${qty === 1 ? 'falta' : 'faltan'} ${units(qty)} en total, porque ${dc} no tiene existencia suficiente.`,

    loadingOne: 'Cargando el traspaso',
    fromTo: 'a',
    actions: { ship: 'Enviar', receive: 'Recibir', cancel: 'Cancelar traspaso' },
    confirmTitle: {
      ship: (code) => `¿Enviar ${code}?`,
      receive: (code) => `¿Recibir ${code}?`,
      cancel: (code) => `¿Cancelar ${code}?`,
    },
    confirm: { ship: 'Sí, enviar', receive: 'Sí, recibir', cancel: 'Sí, cancelar el traspaso' },
    size: (qty, n) => `${units(qty)} en ${lines(n)}`,
    consequence: {
      ship: (size, from) => `De la existencia de ${from} se descuenta lo siguiente: ${size}. Un traspaso enviado no se puede deshacer.`,
      receive: (size, _from, to) => `A la existencia de ${to} se suma lo siguiente: ${size}. Un traspaso recibido no se puede deshacer.`,
      cancel: (size) => `No se enviará este traspaso (${size}). Todavía no se ha movido mercancía. Un traspaso cancelado no se puede reabrir.`,
    },
    summary: (size, onTheWayTo) => `${size}${onTheWayTo ? `, en camino a ${onTheWayTo}` : ''}.`,
    progress: 'Avance',
    stageDrafted: 'Creado',
    notYet: 'Todavía no',
    changedTitle: 'Alguien modificó este traspaso mientras lo tenías abierto',
    changed: (status) => `Tu cambio no se guardó. Así está ahora el traspaso: ${status.toLowerCase()}. Revísalo antes de continuar.`,
    nothingShipped: 'No se envió nada: no hay existencia suficiente',
    cancelled: 'Se canceló antes de enviarse. No se movió mercancía.',
    afterCancel: (link, store) => (
      <>
        Si el plan se calculó mientras este borrador estaba abierto, contó estas unidades como en camino. Recalcúlalo en {link('Qué comprar')} antes de volver a
        solicitar mercancía para {store}.
      </>
    ),
  },

  abc: {
    title: 'Clasificación ABC',
    pageTitle: 'Clasificación ABC',
    subtitle: (from, to) => `Productos ordenados por ventas dentro de su línea${from && to ? `, del ${from} al ${to}` : ''}.`,
    theChain: 'toda la cadena',
    rankedBy: 'Clasificar',
    byBranch: 'Por sucursal',
    byZone: 'Por zona',
    zone: 'Zona',
    branchIgnored: 'La sucursal de arriba no aplica aquí.',
    recalculate: 'Recalcular las clases',
    rank: 'Clasificar los productos',
    ranking: 'Clasificando…',
    result: (n, day, link) => (
      <>
        {plural(n, 'clase calculada', 'clases calculadas')} al {day}. El plan conserva las anteriores hasta que lo {link('recalcules')}.
      </>
    ),
    loading: 'Cargando las clases',
    sellsNothingTitle: (dc) => `${dc} no vende, así que no tiene clasificación propia`,
    sellsNothing: (link) => (
      <>
        Surte a las tiendas. Sus ideales usan las clases de toda la cadena, que se obtienen con las ventas de todas las tiendas juntas. Están en la columna Clase de{' '}
        {link('Qué comprar')}.
      </>
    ),
    showStores: 'Ver las clases de todas las tiendas',
    neverTitle: 'Los productos todavía no están clasificados',
    never: 'La clasificación toma las ventas de los últimos 180 días y asigna a cada producto una clase, que define cuánto inventario de seguridad lleva.',
    neverForRole: (role) => `La puede calcular Compras o un gerente. Con tu rol (${role}) podrás consultarla después.`,
    headline: (share, sales, place) => `El ${share} de los productos genera el ${sales} de las ventas de ${place}`,
    nothingSold: (place) => `No hubo ventas en ${place} en el periodo`,
    addedUp: 'Estas cifras suman la clasificación que cada tienda hace de sus propios productos, así que un producto cuenta una vez por tienda.',
    newClass: 'NUEVO',
    holds: 'Qué incluye',
    rules: {
      AAA: 'El primer 50% de las ventas de una línea',
      AA: 'El 20% siguiente',
      A: 'El 10% siguiente',
      B: 'El 15% siguiente',
      C: 'El último 5% y lo que no se vendió',
      NEW: 'Menos de 90 días de alta, sin clasificar',
    },
    products: 'Productos',
    unitsSold: 'Unidades vendidas',
    salesAtCost: 'Ventas a costo',
    serviceLevel: 'Nivel de servicio',
    serviceLevelHelp:
      'El nivel de servicio es qué tan seguido el inventario de seguridad de una clase debe evitar el desabasto. Los productos que más se venden tienen más protección.',
    readout: (name, count, sold, value) => `${name}: ${plural(count, 'producto vendió', 'productos vendieron')} ${units(sold)} por ${value}.`,
    readoutHint: 'Pasa el cursor sobre una clase para ver sus cifras. Elígela para listar sus productos.',
    productsOfZone: (zone) => `Productos según las ventas de toda la zona ${zone}`,
    productsOf: (branch) => (branch ? `Productos en ${branch}` : 'Productos en cada tienda'),
    loadingRanking: 'Cargando la clasificación',
    noneTitle: 'Ningún producto coincide',
    none: 'Ningún producto de esta línea tiene esta clase.',
    lineRank: 'Lugar en la línea',
    classInZone: 'Clase en la zona',
    runningShare: '% acumulado',
    openCalculation: 'Ver su cálculo',
    new: 'Nuevo',
  },

  catalog: {
    products: 'Productos',
    productsHelp: 'Todo lo que vende la cadena, por SKU.',
    noProductsAtAll: 'Todavía no hay productos',
    loadingProducts: 'Cargando los productos',

    loadingProduct: 'Cargando el producto',
    productData: 'Datos del producto',
    discontinued: 'Descontinuado',
    since: 'En el catálogo desde',
    stockByBranch: 'Existencia por sucursal',
    loadingStock: 'Cargando la existencia',
    outdated: (n) => (
      <>
        <strong>Después del último cálculo cambiaron la existencia, los traspasos o las órdenes {ofThe(n, 'una sucursal', 'sucursales')}.</strong> Las sugerencias
        marcadas como “Anterior” son de antes del cambio.
      </>
    ),
    suggestedFor: (n, branch) => `${int(n)} sugeridas para ${branch}: ver el cálculo`,
    planned: (dc) =>
      `${dc ?? 'El CEDIS'} compra lo que se le sugiere; una tienda lo solicita por traspaso. La clase, el ideal y lo sugerido son del último cálculo, que se abre desde cada cifra; la existencia es la actual.`,
    notPlanned: 'La clase, el ideal y lo sugerido aparecerán cuando se calcule el plan.',
    recent: 'Movimientos recientes',
    recentAt: (branch) => `Movimientos recientes en ${branch}`,
    neverMoved: 'Todavía no tiene movimientos.',
    openMovements: 'Ver sus movimientos con el saldo',

    suppliers: 'Proveedores',
    supplierCount: (n) => `${plural(n, 'proveedor', 'proveedores')}. El tiempo de entrega es el que cotizan, desde el pedido hasta la entrega.`,
    loadingSuppliers: 'Cargando los proveedores',
    leadDays: 'Días de entrega',
    loadingSupplier: 'Cargando el proveedor',
    quotes: (code, origin, leadDays) => (
      <>
        {code}, {origin}. Cotiza {days(leadDays)} desde el pedido hasta la entrega.
      </>
    ),
    openOrders: 'Órdenes de compra abiertas',
    nothingOnOrder: 'No hay nada por recibir. Los borradores se generan desde Qué comprar.',
    someOf: (shown, total) => `${int(shown)} de ${int(total)} órdenes abiertas.`,
    noProducts: 'Este proveedor no tiene productos',

    branches: 'Sucursales',
    branchesHelp: (dc, n) => `${dc} compra para las ${n} tiendas y las surte por traspaso.`,
    figuresAsOf: (day) => `Ventas hasta el ${day}; la existencia es la actual.`,
    loadingBranches: 'Cargando las sucursales',
    branchesByZone: 'Sucursales por zona',
    city: 'Ciudad',
    outAt: (n, branch) => `${int(n)} en desabasto en ${branch}`,
  },
}
