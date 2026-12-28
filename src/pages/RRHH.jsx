import React, { useState, useEffect } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { 
  Users, CalendarDays, DollarSign, CheckCircle2, History, HandCoins, 
  Palmtree, Clock, FileText, Check, X, AlertCircle, Plus, Eye, Edit3, 
  Search, ShieldAlert, Award, Briefcase, Phone, Mail, MapPin, 
  Calendar, CreditCard, ChevronRight, Sparkles, Filter, CheckCheck,
  Trash2, CalendarPlus, XCircle, User, Store, KeyRound, ShieldCheck, UserPlus, Lock,
  Package, Landmark, Building2, Printer, Save, RotateCcw, Banknote, Download
} from 'lucide-react';
import { exportToCSV } from '../utils/exportUtils';
import toast from 'react-hot-toast';
import { useConfirm } from '../context/ConfirmContext';
import { reverseAndDeletePayroll, saveOrRectifyPayroll, reverseAndDeleteEmployeeDebt, logSystemAudit } from '../utils/integrityService';
import { round2, parseDecimalInput, sanitizeDecimalInput } from '../utils/numberUtils';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import BitacoraAccesosSucursales from '../components/rrhh/BitacoraAccesosSucursales';
import { formatSucursalLabel, getDocBranch, getLocalDateKey, formatDateNI, formatDateTimeNI } from '../utils/dateUtils';
import { provisionUserInSecondaryAuth } from '../utils/authBridge';
import { recalculateTurnoTotals, payEmployeeDebt, getSelectableTurnos, normalizePaymentMethod } from '../utils/cashTurnoService';

const PERMISOS_CATEGORIAS = {
  'Ventas y Facturación': [
    { id: 'VER_POS', label: 'Acceso a Caja POS' },
    { id: 'FACTURAR_MULTISUCURSAL', label: 'Facturar desde Todas las Sucursales (Multisucursal)' },
    { id: 'ANULAR_FACTURA', label: 'Anular Facturas' }
  ],
  'Órdenes y Taller': [
    { id: 'VER_TALLER', label: 'Ver Órdenes de Trabajo' }
  ],
  'Inventario y Compras': [
    { id: 'VER_INVENTARIO', label: 'Ver Inventario' },
    { id: 'VER_COMPRAS', label: 'Ver Compras' },
    { id: 'CREAR_PRODUCTO', label: 'Crear/Editar Productos' },
    { id: 'AJUSTE_INVENTARIO', label: 'Ajustar Stock Manualmente' }
  ],
  'Finanzas y Cuentas': [
    { id: 'VER_CONTABILIDAD', label: 'Acceso a Contabilidad y Libro Diario' },
    { id: 'VER_CXC', label: 'Ver Cuentas por Cobrar (CxC)' },
    { id: 'VER_CXP', label: 'Ver Cuentas por Pagar (CxP)' },
    { id: 'VER_REPORTES', label: 'Ver Reportes y Estadísticas' }
  ],
  'Catálogos y Usuarios': [
    { id: 'VER_CLIENTES', label: 'Ver Clientes' },
    { id: 'VER_PROVEEDORES', label: 'Ver Proveedores' },
    { id: 'VER_CATALOGOS', label: 'Acceder a Ajustes / Catálogos' },
    { id: 'VER_USUARIOS', label: 'Gestionar Usuarios y RRHH' }
  ]
};

const VALID_RRHH_TABS = ['expedientes', 'asistencia', 'accesos_sucursales', 'solicitudes', 'generar', 'historial', 'deudas'];

export default function RRHH() {
  const { user, sucursalActiva } = useAuth();
  const { confirm, confirmWithReason } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [savingAction, setSavingAction] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    return t && VALID_RRHH_TABS.includes(t) ? t : 'expedientes';
  }); // expedientes, asistencia, solicitudes, generar, historial, deudas

  useEffect(() => {
    const t = searchParams.get('tab');
    const resolved = t && VALID_RRHH_TABS.includes(t) ? t : 'expedientes';
    if (resolved !== activeTab) setActiveTab(resolved);
  }, [searchParams]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    if (nextTab === 'expedientes') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextTab }, { replace: true });
    }
  };
  
  // Datos principales
  const [usuarios, setUsuarios] = useState([]);
  const [cajas, setCajas] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [ordenes, setOrdenes] = useState([]);
  const [deudas, setDeudas] = useState([]);
  const [nominas, setNominas] = useState([]);
  const [solicitudes, setSolicitudes] = useState([]);
  const [asistencias, setAsistencias] = useState({});
  const [turnosAbiertos, setTurnosAbiertos] = useState([]);
  const [turnosTodos, setTurnosTodos] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [loading, setLoading] = useState(true);

  // Modal para registrar nuevo colaborador y usuario del sistema
  const [isNuevoUsuarioModalOpen, setIsNuevoUsuarioModalOpen] = useState(false);
  const [nuevoUsuarioForm, setNuevoUsuarioForm] = useState({
    nombre_completo: '',
    cedula: '',
    telefono: '',
    direccion: '',
    fecha_ingreso: getLocalDateKey(),
    usuario: '',
    password: '',
    rol: 'Usuario',
    funcion: 'Mecánico',
    permisos: [],
    permite_multisucursal: false,
    estado: 'Activo',
    id_sucursal: 'SUC-01',
    id_caja_asignada: '',
    nombre_caja_asignada: '',
    tipo_salario: 'Comisión',
    salario_base: 0,
    porcentaje_comision: 50,
    contacto_emergencia: '',
    notas_expediente: ''
  });

  // Filtros y búsquedas
  const [sucursal, setSucursal] = useState(sucursalActiva || 'SUC-01');
  const [fechaAsistencia, setFechaAsistencia] = useState(getLocalDateKey());
  const [searchEmpleado, setSearchEmpleado] = useState('');

  // Estados para Generar Nómina
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [periodicidadPlanilla, setPeriodicidadPlanilla] = useState('Quincenal'); // 'Semanal' | 'Quincenal' | 'Mensual'
  const [filtroPeriodicidad, setFiltroPeriodicidad] = useState('todos'); // 'todos' | 'coincidentes'
  const [deducirInssGlobal, setDeducirInssGlobal] = useState(true);
  const [deducirIrGlobal, setDeducirIrGlobal] = useState(true);
  const [nominaBorrador, setNominaBorrador] = useState(null);
  const [editingNomina, setEditingNomina] = useState(null);
  const [viewingNomina, setViewingNomina] = useState(null);
  const [savingNomina, setSavingNomina] = useState(false);

  // Estados para Modal de Expediente
  const [selectedExpediente, setSelectedExpediente] = useState(null);
  const [isExpedienteModalOpen, setIsExpedienteModalOpen] = useState(false);
  const [expedienteTab, setExpedienteTab] = useState('general'); // general, prestaciones, deudas
  const [formExpediente, setFormExpediente] = useState({});

  // Estados para Registro de Período de Vacaciones
  const [isPeriodoModalOpen, setIsPeriodoModalOpen] = useState(false);
  const [periodoForm, setPeriodoForm] = useState({
    fecha_inicio: '',
    fecha_fin: '',
    dias: 1,
    periodo_correspondiente: '',
    observaciones: ''
  });
  const [periodoAEliminar, setPeriodoAEliminar] = useState(null);

  // Estados para Modal de Deuda Manual
  const [isDeudaModalOpen, setIsDeudaModalOpen] = useState(false);
  const [deudaForm, setDeudaForm] = useState({ 
    id_empleado: '', 
    tipo: 'Adelanto', // Adelanto, Préstamo, Crédito
    monto_total: '', 
    cuota_por_pago: '',
    motivo: '',
    sucursal: sucursalActiva || 'SUC-01',
    origen_desembolso: 'caja_pos',
    id_turno: '',
    id_cuenta_bancaria: '',
    comprobante: ''
  });

  // Modal unificado para elegir de dónde sale el dinero al Aprobar solicitud o Vincular salida existente
  const [desembolsoModal, setDesembolsoModal] = useState(null);
  const [desembolsoSubmitting, setDesembolsoSubmitting] = useState(false);

  // Modal para abonar/liquidar deuda de empleado
  const [abonoDeuda, setAbonoDeuda] = useState(null);
  const [abonoDeudaSubmitting, setAbonoDeudaSubmitting] = useState(false);
  const [abonoDeudaForm, setAbonoDeudaForm] = useState({
    monto: '',
    metodo_pago: 'Efectivo',
    destino_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    referencia: '',
    observacion: ''
  });

  // Modal SuperAdmin para editar/corregir deuda existente de empleado
  const [editingDeuda, setEditingDeuda] = useState(null);
  const [editDeudaForm, setEditDeudaForm] = useState({
    id_empleado: '',
    tipo: 'Adelanto',
    monto_total: '',
    cuota_por_pago: '',
    saldo_pendiente: '',
    sucursal: 'SUC-01',
    motivo: '',
    estado: 'Activo'
  });

  // Modal para rechazar solicitud con motivo
  const [solicitudARechazar, setSolicitudARechazar] = useState(null);
  const [motivoRechazo, setMotivoRechazo] = useState('');

  useEffect(() => {
    // 1. Cargar empleados/usuarios
    const unsubUsr = onValue(ref(rtdb, 'usuarios'), snap => {
      if (snap.exists()) {
        const parsed = Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] }));
        setUsuarios(parsed);
      } else {
        setUsuarios([]);
      }
    });

    // 2. Cargar órdenes de trabajo
    const unsubOT = onValue(ref(rtdb, 'ordenes_trabajo'), snap => {
      if (snap.exists()) {
        setOrdenes(Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] })).filter(ot => ot && ot.estado !== 'Cancelada'));
      }
    });

    // 3. Cargar deudas / deducciones
    const unsubAd = onValue(ref(rtdb, 'deudas_empleados'), snap => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] }));
        setDeudas(list.sort((a,b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0)));
      } else {
        setDeudas([]);
      }
    });

    // 4. Cargar nóminas
    const unsubNom = onValue(ref(rtdb, 'nominas'), snap => {
      if (snap.exists()) {
        const parsed = Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] }));
        setNominas(parsed.sort((a,b) => new Date(b.fecha_generacion || 0) - new Date(a.fecha_generacion || 0)));
      } else {
        setNominas([]);
      }
    });

    // 5. Cargar solicitudes de empleados
    const unsubSol = onValue(ref(rtdb, 'solicitudes_empleados'), snap => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] }));
        setSolicitudes(list.sort((a,b) => new Date(b.fecha_solicitud || 0) - new Date(a.fecha_solicitud || 0)));
      } else {
        setSolicitudes([]);
      }
    });

    // 6. Cargar Cajas Registradoras
    const unsubCajas = onValue(ref(rtdb, 'configuracion/cajas'), snap => {
      if (snap.exists()) {
        const val = snap.val();
        setCajas(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setCajas([]);
      }
    });

    // 7. Cargar Sucursales
    const unsubSuc = onValue(ref(rtdb, 'configuracion/sucursales'), snap => {
      if (snap.exists()) {
        const val = snap.val();
        setSucursalesList(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setSucursalesList([]);
      }
    });

    // 8. Cargar Turnos de Caja POS (abiertos para desembolsos, todos para abonos Admin/SuperAdmin)
    const unsubTurnos = onValue(ref(rtdb, 'turnos_caja'), snap => {
      if (snap.exists()) {
        const val = snap.val();
        const todos = Object.keys(val).map(k => ({ id: k, ...val[k] }));
        setTurnosTodos(todos);
        setTurnosAbiertos(todos.filter(t => t.estado === 'Abierta'));
      } else {
        setTurnosTodos([]);
        setTurnosAbiertos([]);
      }
    });

    // 9. Cargar Cuentas Bancarias activas (para adelantos/préstamos pagados por transferencia/banco)
    const unsubBancos = onValue(ref(rtdb, 'cuentas_bancarias'), snap => {
      if (snap.exists()) {
        const val = snap.val();
        const activas = Object.keys(val)
          .map(k => ({ id: k, ...val[k] }))
          .filter(c => c.estado !== 'Inactiva');
        setCuentasBancarias(activas);
      } else {
        setCuentasBancarias([]);
      }
    });

    setLoading(false);

    return () => { unsubUsr(); unsubOT(); unsubAd(); unsubNom(); unsubSol(); unsubCajas(); unsubSuc(); unsubTurnos(); unsubBancos(); };
  }, []);

  // Cargar asistencia de la fecha seleccionada y sucursal
  useEffect(() => {
    if (!fechaAsistencia || !sucursal) return;
    const asisRef = ref(rtdb, `asistencia/${sucursal}/${fechaAsistencia}`);
    const unsubAsis = onValue(asisRef, snap => {
      if (snap.exists()) {
        setAsistencias(snap.val());
      } else {
        setAsistencias({});
      }
    });
    return () => unsubAsis();
  }, [fechaAsistencia, sucursal]);

  // Solicitudes pendientes
  const solicitudesPendientes = solicitudes.filter(s => s.estado === 'Pendiente');

  // Helper para normalizar y ordenar períodos de vacaciones de un empleado
  const getPeriodosVacaciones = (emp) => {
    if (!emp || !emp.periodos_vacaciones) return [];
    const list = Array.isArray(emp.periodos_vacaciones)
      ? [...emp.periodos_vacaciones]
      : Object.keys(emp.periodos_vacaciones).map(k => ({
          id: k,
          ...emp.periodos_vacaciones[k]
        }));
    return list.sort((a, b) => new Date(b.fecha_inicio || 0) - new Date(a.fecha_inicio || 0));
  };

  // Helpers de cálculos laborales de Nicaragua
  const calcAntiguedad = (fechaIngresoStr) => {
    if (!fechaIngresoStr) return { anos: 0, meses: 0, dias: 0, texto: 'Sin fecha registrada', mesesTotales: 0, tieneFecha: false };
    const inicio = new Date(fechaIngresoStr + (fechaIngresoStr.length === 10 ? 'T00:00:00' : ''));
    const fin = new Date();
    if (isNaN(inicio.getTime())) return { anos: 0, meses: 0, dias: 0, texto: 'Fecha no válida', mesesTotales: 0, tieneFecha: false };
    
    let anos = fin.getFullYear() - inicio.getFullYear();
    let meses = fin.getMonth() - inicio.getMonth();
    let dias = fin.getDate() - inicio.getDate();
    if (dias < 0) {
      meses -= 1;
      dias += new Date(fin.getFullYear(), fin.getMonth(), 0).getDate();
    }
    if (meses < 0) {
      anos -= 1;
      meses += 12;
    }
    const mesesTotales = Math.max(0, (anos * 12) + meses + (dias / 30));
    const texto = anos > 0 ? `${anos} a, ${meses} m` : `${meses} m, ${dias} d`;
    return { anos, meses, dias, texto, mesesTotales, tieneFecha: true };
  };

  const calcVacaciones = (emp) => {
    if (!emp) return { diasAcumulados: 0, diasTomados: 0, diasDisponibles: 0, saldoReal: 0, periodos: [], tieneFecha: false };
    const antig = calcAntiguedad(emp.fecha_ingreso);
    // Art. 76 Código del Trabajo de Nicaragua: 15 días continuos por cada 6 meses continuos = 2.5 días por mes trabajado
    const diasAcumulados = antig.tieneFecha ? Number((antig.mesesTotales * 2.5).toFixed(1)) : 0;
    const periodos = getPeriodosVacaciones(emp);
    
    // Si tiene períodos registrados en bitácora, ese es el valor 100% auditado con fechas
    const diasTomadosPeriodos = periodos.reduce((acc, p) => acc + Number(p.dias || 0), 0);
    const diasTomados = periodos.length > 0 
      ? Number(diasTomadosPeriodos.toFixed(1)) 
      : Number(emp.dias_vacaciones_tomados || 0);

    const saldoReal = Number((diasAcumulados - diasTomados).toFixed(1));
    const diasDisponibles = Math.max(0, saldoReal);
    return { diasAcumulados, diasTomados, diasDisponibles, saldoReal, periodos, tieneFecha: antig.tieneFecha };
  };

  const calcPrestacionesNicaragua = (emp) => {
    const { anos, meses, dias, tieneFecha } = calcAntiguedad(emp?.fecha_ingreso);
    const salarioBase = Number(emp?.salario_base || 0);
    
    if (!tieneFecha || salarioBase <= 0) {
      return { aguinaldoAcumulado: 0, indemnizacionMonto: 0, mesesIndemnizacion: 0 };
    }

    // Aguinaldo (Décimo Tercer Mes, Ley laboral de Nicaragua): ciclo 1 dic → 30 nov (tope 12 meses)
    const hoy = new Date();
    const dicYear = hoy.getMonth() === 11 ? hoy.getFullYear() : hoy.getFullYear() - 1;
    const inicioCiclo = new Date(dicYear, 11, 1);
    const fechaIngreso = emp?.fecha_ingreso ? new Date(`${String(emp.fecha_ingreso).slice(0, 10)}T00:00:00-06:00`) : inicioCiclo;
    const baseInicio = fechaIngreso > inicioCiclo ? fechaIngreso : inicioCiclo;
    const diffMs = Math.max(0, hoy.getTime() - baseInicio.getTime());
    const mesesPeriodoAguinaldo = Math.min(12, Math.max(0, Math.round((diffMs / (1000 * 60 * 60 * 24 * 30.4375)) * 100) / 100));
    const aguinaldoAcumulado = round2((salarioBase / 12) * mesesPeriodoAguinaldo);

    // Indemnización por Años de Servicio (Art. 45): 1 mes por cada uno de los primeros 3 años, y 20 días por año adicional (máx 5 meses)
    const fracAnos = anos + (meses / 12) + (dias / 365);
    let mesesIndemnizacion = 0;
    if (fracAnos <= 3) {
      mesesIndemnizacion = fracAnos * 1;
    } else {
      mesesIndemnizacion = Math.min(5, 3 + ((fracAnos - 3) * (20 / 30)));
    }
    const indemnizacionMonto = Number((salarioBase * mesesIndemnizacion).toFixed(2));

    return {
      aguinaldoAcumulado,
      indemnizacionMonto,
      mesesIndemnizacion: Number(mesesIndemnizacion.toFixed(2))
    };
  };

  // Abrir Ficha de Expediente
  const handleOpenExpediente = (emp) => {
    setSelectedExpediente(emp);
    const hasMulti = Boolean(emp.permite_multisucursal || emp.permisos?.includes('FACTURAR_MULTISUCURSAL'));
    setFormExpediente({
      nombre_completo: emp.nombre_completo || '',
      cedula: emp.cedula || '',
      telefono: emp.telefono || '',
      direccion: emp.direccion || '',
      fecha_ingreso: emp.fecha_ingreso || '',
      funcion: emp.funcion || 'Mecánico',
      id_sucursal: emp.id_sucursal || 'SUC-01',
      estado: emp.estado || 'Activo',
      tipo_salario: emp.tipo_salario || 'Comisión',
      salario_base: emp.salario_base || 0,
      porcentaje_comision: emp.porcentaje_comision || 50,
      periodicidad_pago: emp.periodicidad_pago || 'Quincenal',
      aplica_inss: emp.aplica_inss !== undefined ? Boolean(emp.aplica_inss) : false,
      base_calculo_inss: emp.base_calculo_inss || (Number(emp.salario_base) > 0 ? 'salario_base' : 'comisiones'),
      aplica_ir: emp.aplica_ir !== undefined ? Boolean(emp.aplica_ir) : false,
      dias_vacaciones_tomados: emp.dias_vacaciones_tomados || 0,
      contacto_emergencia: emp.contacto_emergencia || '',
      notas_expediente: emp.notas_expediente || '',
      // Acceso al sistema y credenciales
      usuario: emp.usuario || '',
      password: emp.password || '',
      rol: emp.rol || 'Usuario',
      permisos: emp.permisos || [],
      permite_multisucursal: hasMulti,
      // Caja Registradora
      id_caja_asignada: emp.id_caja_asignada || '',
      nombre_caja_asignada: emp.nombre_caja_asignada || ''
    });
    setExpedienteTab('general');
    setIsExpedienteModalOpen(true);
  };

  // Guardar Edición de Expediente
  const handleSaveExpediente = async (e) => {
    e.preventDefault();
    if (savingAction || !selectedExpediente) return;

    setSavingAction(true);
    try {
      const activeEmp = usuarios.find(u => u.id === selectedExpediente.id) || selectedExpediente;
      const periodos = getPeriodosVacaciones(activeEmp);
      const totalTomados = periodos.length > 0
        ? Number(periodos.reduce((acc, p) => acc + Number(p.dias || 0), 0).toFixed(1))
        : Number(formExpediente.dias_vacaciones_tomados || 0);

      let perms = [...(formExpediente.permisos || [])];
      if (formExpediente.permite_multisucursal && !perms.includes('FACTURAR_MULTISUCURSAL')) {
        perms.push('FACTURAR_MULTISUCURSAL');
      } else if (!formExpediente.permite_multisucursal && perms.includes('FACTURAR_MULTISUCURSAL')) {
        perms = perms.filter(p => p !== 'FACTURAR_MULTISUCURSAL');
      }

      let resolvedCajaNombre = '';
      if (formExpediente.id_caja_asignada) {
        const foundCaja = cajas.find(c => c.id === formExpediente.id_caja_asignada);
        resolvedCajaNombre = foundCaja ? `${foundCaja.codigo} - ${foundCaja.nombre}` : formExpediente.nombre_caja_asignada;
      }

      const updateData = {
        nombre_completo: formExpediente.nombre_completo.trim(),
        cedula: formExpediente.cedula ? formExpediente.cedula.trim() : '',
        telefono: formExpediente.telefono ? formExpediente.telefono.trim() : '',
        direccion: formExpediente.direccion ? formExpediente.direccion.trim() : '',
        fecha_ingreso: formExpediente.fecha_ingreso || '',
        funcion: formExpediente.funcion,
        id_sucursal: formExpediente.id_sucursal,
        estado: formExpediente.estado,
        tipo_salario: formExpediente.tipo_salario,
        salario_base: Number(formExpediente.salario_base) || 0,
        porcentaje_comision: Number(formExpediente.porcentaje_comision) || 0,
        periodicidad_pago: formExpediente.periodicidad_pago || 'Quincenal',
        aplica_inss: Boolean(formExpediente.aplica_inss),
        base_calculo_inss: formExpediente.base_calculo_inss || 'salario_base',
        aplica_ir: Boolean(formExpediente.aplica_ir),
        dias_vacaciones_tomados: totalTomados,
        contacto_emergencia: formExpediente.contacto_emergencia ? formExpediente.contacto_emergencia.trim() : '',
        notas_expediente: formExpediente.notas_expediente ? formExpediente.notas_expediente.trim() : '',
        usuario: formExpediente.usuario ? formExpediente.usuario.trim() : (selectedExpediente.usuario || ''),
        rol: formExpediente.rol || selectedExpediente.rol || 'Usuario',
        permisos: perms,
        permite_multisucursal: Boolean(formExpediente.permite_multisucursal),
        id_caja_asignada: formExpediente.id_caja_asignada || '',
        nombre_caja_asignada: resolvedCajaNombre
      };

      // No sobrescribir password en texto plano si la cuenta ya fue migrada a Firebase Auth
      if (formExpediente.password && formExpediente.password.trim() && !selectedExpediente.auth_uid) {
        updateData.password = formExpediente.password.trim();
      }

      await update(ref(rtdb, `usuarios/${selectedExpediente.id}`), updateData);
      await logSystemAudit({
        modulo: 'RRHH / Personal',
        accion: 'EDITAR_EXPEDIENTE_EMPLEADO',
        entidadId: selectedExpediente.id,
        referencia: updateData.nombre_completo,
        sucursal: updateData.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || 'Gerencia',
        resumen: `Expediente actualizado: rol "${selectedExpediente.rol}" → "${updateData.rol}", salario=${updateData.salario_base}, comisión=${updateData.porcentaje_comision}%, estado=${updateData.estado}.`
      }).catch(() => {});

      // Sincronizar cuenta de acceso y rol por UID si el colaborador ya está vinculado
      const targetUsername = updateData.usuario || selectedExpediente.usuario || '';
      if (formExpediente.password && formExpediente.password.trim() && targetUsername) {
        try {
          const authRes = await provisionUserInSecondaryAuth(targetUsername, formExpediente.password.trim());
          if (authRes.ok && authRes.uid) {
            await update(ref(rtdb, `usuarios/${selectedExpediente.id}`), {
              auth_uid: authRes.uid,
              auth_email: authRes.email,
              auth_migrated_at: new Date().toISOString()
            });
            update(ref(rtdb, `usuarios_auth/${authRes.uid}`), {
              rol: updateData.rol || '',
              estado: updateData.estado || 'Activo',
              user_id: selectedExpediente.id,
              actualizado_en: new Date().toISOString()
            }).catch(() => {});
          } else if (authRes.code === 'auth/email-already-in-use') {
            toast('Expediente guardado. Para cambiar la contraseña de una cuenta existente, solicita el restablecimiento a soporte técnico.', { icon: 'ℹ️', duration: 6000 });
          }
        } catch (authErr) {
          console.warn('No se pudo actualizar cuenta de acceso:', authErr);
        }
      } else if (selectedExpediente.auth_uid) {
        update(ref(rtdb, `usuarios_auth/${selectedExpediente.auth_uid}`), {
          rol: updateData.rol || '',
          estado: updateData.estado || 'Activo',
          user_id: selectedExpediente.id,
          actualizado_en: new Date().toISOString()
        }).catch(() => {});
      }

      // Sincronizar asignación de caja en configuracion/cajas
      const previousCajaId = selectedExpediente.id_caja_asignada;
      if (previousCajaId && previousCajaId !== formExpediente.id_caja_asignada) {
        try {
          await update(ref(rtdb, `configuracion/cajas/${previousCajaId}`), {
            usuario_asignado_id: '',
            usuario_asignado_nombre: 'Sin Asignar'
          });
        } catch (e) {
          console.error("Error liberando caja previa:", e);
        }
      }

      if (formExpediente.id_caja_asignada) {
        try {
          await update(ref(rtdb, `configuracion/cajas/${formExpediente.id_caja_asignada}`), {
            usuario_asignado_id: selectedExpediente.id,
            usuario_asignado_nombre: formExpediente.nombre_completo.trim()
          });
        } catch (e) {
          console.error("Error asignando nueva caja:", e);
        }
      }

      toast.success('Expediente y accesos actualizados exitosamente');
      setIsExpedienteModalOpen(false);
    } catch (err) {
      toast.error('Error al actualizar expediente: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  const handleOpenNuevoColaborador = () => {
    setNuevoUsuarioForm({
      nombre_completo: '',
      cedula: '',
      telefono: '',
      direccion: '',
      fecha_ingreso: getLocalDateKey(),
      usuario: '',
      password: '',
      rol: 'Usuario',
      funcion: 'Mecánico',
      permisos: [],
      permite_multisucursal: false,
      estado: 'Activo',
      id_sucursal: 'SUC-01',
      id_caja_asignada: '',
      nombre_caja_asignada: '',
      tipo_salario: 'Comisión',
      salario_base: 0,
      porcentaje_comision: 50,
      periodicidad_pago: 'Quincenal',
      aplica_inss: false,
      base_calculo_inss: 'salario_base',
      aplica_ir: false,
      contacto_emergencia: '',
      notas_expediente: ''
    });
    setIsNuevoUsuarioModalOpen(true);
  };

  const handleSaveNuevoColaborador = async (e) => {
    e.preventDefault();
    if (savingAction) return;
    if (!nuevoUsuarioForm.nombre_completo.trim()) {
      return toast.error("El nombre completo es requerido");
    }
    if (!nuevoUsuarioForm.usuario.trim() || !nuevoUsuarioForm.password.trim()) {
      return toast.error("Usuario y contraseña de acceso al sistema son requeridos");
    }

    if (usuarios.some(u => u.usuario?.toLowerCase() === nuevoUsuarioForm.usuario.trim().toLowerCase())) {
      return toast.error("El nombre de usuario ya está registrado en el sistema");
    }

    setSavingAction(true);
    try {
      const itemRef = push(ref(rtdb, 'usuarios'));
      const userId = itemRef.key;

      let perms = [...nuevoUsuarioForm.permisos];
      if (nuevoUsuarioForm.permite_multisucursal && !perms.includes('FACTURAR_MULTISUCURSAL')) {
        perms.push('FACTURAR_MULTISUCURSAL');
      } else if (!nuevoUsuarioForm.permite_multisucursal && perms.includes('FACTURAR_MULTISUCURSAL')) {
        perms = perms.filter(p => p !== 'FACTURAR_MULTISUCURSAL');
      }

      let resolvedCajaNombre = '';
      if (nuevoUsuarioForm.id_caja_asignada) {
        const foundCaja = cajas.find(c => c.id === nuevoUsuarioForm.id_caja_asignada);
        resolvedCajaNombre = foundCaja ? `${foundCaja.codigo} - ${foundCaja.nombre}` : nuevoUsuarioForm.nombre_caja_asignada;
      }

      const payload = {
        nombre_completo: nuevoUsuarioForm.nombre_completo.trim(),
        cedula: nuevoUsuarioForm.cedula ? nuevoUsuarioForm.cedula.trim() : '',
        telefono: nuevoUsuarioForm.telefono ? nuevoUsuarioForm.telefono.trim() : '',
        direccion: nuevoUsuarioForm.direccion ? nuevoUsuarioForm.direccion.trim() : '',
        fecha_ingreso: nuevoUsuarioForm.fecha_ingreso || getLocalDateKey(),
        usuario: nuevoUsuarioForm.usuario.trim(),
        password: nuevoUsuarioForm.password.trim(),
        rol: nuevoUsuarioForm.rol,
        funcion: nuevoUsuarioForm.funcion,
        permisos: perms,
        estado: nuevoUsuarioForm.estado,
        id_sucursal: nuevoUsuarioForm.id_sucursal,
        permite_multisucursal: Boolean(nuevoUsuarioForm.permite_multisucursal),
        tipo_salario: nuevoUsuarioForm.tipo_salario,
        salario_base: Number(nuevoUsuarioForm.salario_base) || 0,
        porcentaje_comision: Number(nuevoUsuarioForm.porcentaje_comision) || 0,
        periodicidad_pago: nuevoUsuarioForm.periodicidad_pago || 'Quincenal',
        aplica_inss: Boolean(nuevoUsuarioForm.aplica_inss),
        base_calculo_inss: nuevoUsuarioForm.base_calculo_inss || 'salario_base',
        aplica_ir: Boolean(nuevoUsuarioForm.aplica_ir),
        id_caja_asignada: nuevoUsuarioForm.id_caja_asignada || '',
        nombre_caja_asignada: resolvedCajaNombre,
        contacto_emergencia: nuevoUsuarioForm.contacto_emergencia ? nuevoUsuarioForm.contacto_emergencia.trim() : '',
        notas_expediente: nuevoUsuarioForm.notas_expediente ? nuevoUsuarioForm.notas_expediente.trim() : '',
        dias_vacaciones_tomados: 0
      };

      await set(itemRef, payload);
      await logSystemAudit({
        modulo: 'RRHH / Personal',
        accion: 'CREAR_COLABORADOR',
        entidadId: userId,
        referencia: payload.nombre_completo,
        sucursal: payload.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || 'Gerencia',
        resumen: `Colaborador creado: ${payload.nombre_completo} (usuario: ${payload.usuario}, rol: ${payload.rol}, salario: ${payload.salario_base}).`
      }).catch(() => {});

      // Auto-aprovisionar en Firebase Auth sin cerrar la sesión del administrador
      try {
        const authRes = await provisionUserInSecondaryAuth(payload.usuario, payload.password);
        if (authRes.ok && authRes.uid) {
          await update(itemRef, {
            auth_uid: authRes.uid,
            auth_email: authRes.email,
            auth_migrated_at: new Date().toISOString()
          });
          update(ref(rtdb, `usuarios_auth/${authRes.uid}`), {
            rol: payload.rol || '',
            estado: payload.estado || 'Activo',
            user_id: userId,
            actualizado_en: new Date().toISOString()
          }).catch(() => {});
        } else if (authRes.message) {
          console.warn('Revisión de cuenta de acceso:', authRes.message);
        }
      } catch (authErr) {
        console.warn('Error auto-aprovisionando en Firebase Auth:', authErr);
      }

      if (nuevoUsuarioForm.id_caja_asignada) {
        try {
          await update(ref(rtdb, `configuracion/cajas/${nuevoUsuarioForm.id_caja_asignada}`), {
            usuario_asignado_id: userId,
            usuario_asignado_nombre: nuevoUsuarioForm.nombre_completo.trim()
          });
        } catch (e) {
          console.error("Error sincronizando caja:", e);
        }
      }

      toast.success("Colaborador y acceso al sistema creados exitosamente");
      setIsNuevoUsuarioModalOpen(false);
    } catch (err) {
      toast.error("Error al registrar colaborador: " + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  // Apertura y gestión de período de vacaciones
  const handleAbrirModalPeriodo = (empTarget) => {
    const hoyStr = getLocalDateKey();
    const anioActual = new Date().getFullYear();
    setPeriodoForm({
      fecha_inicio: hoyStr,
      fecha_fin: hoyStr,
      dias: 1,
      periodo_correspondiente: `Período ${anioActual - 1} - ${anioActual}`,
      observaciones: 'Registro histórico de vacaciones gozadas'
    });
    setIsPeriodoModalOpen(true);
  };

  const handlePeriodoFechaChange = (campo, valor) => {
    setPeriodoForm(prev => {
      const nuevo = { ...prev, [campo]: valor };
      if (nuevo.fecha_inicio && nuevo.fecha_fin) {
        const d1 = new Date(nuevo.fecha_inicio + 'T00:00:00');
        const d2 = new Date(nuevo.fecha_fin + 'T00:00:00');
        const diffMs = d2 - d1;
        if (!isNaN(diffMs)) {
          const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
          if (diffDias > 0) {
            nuevo.dias = diffDias;
          }
        }
      }
      return nuevo;
    });
  };

  const handleGuardarPeriodoVacaciones = async (e) => {
    e.preventDefault();
    if (savingAction || !selectedExpediente) return;
    const activeEmp = usuarios.find(u => u.id === selectedExpediente.id) || selectedExpediente;
    const empHireDate = formExpediente.fecha_ingreso || activeEmp.fecha_ingreso;

    if (!periodoForm.fecha_inicio || !periodoForm.fecha_fin) {
      return toast.error('Debe ingresar las fechas de inicio y fin del descanso.');
    }

    const dInicio = new Date(periodoForm.fecha_inicio + 'T00:00:00');
    const dFin = new Date(periodoForm.fecha_fin + 'T00:00:00');

    if (dFin < dInicio) {
      return toast.error('La fecha de fin no puede ser anterior a la fecha de inicio.');
    }

    if (empHireDate) {
      const dIngreso = new Date(empHireDate + 'T00:00:00');
      if (dInicio < dIngreso) {
        return toast.error(`Inconsistencia temporal: La fecha de inicio de vacaciones (${periodoForm.fecha_inicio}) no puede ser anterior a la fecha de contratación del empleado (${empHireDate}). Todo período de descanso debe corresponder al tiempo laborado.`);
      }
    }

    const diasNum = Number(periodoForm.dias);
    if (!diasNum || diasNum <= 0) {
      return toast.error('La cantidad de días debe ser mayor a 0.');
    }

    setSavingAction(true);
    try {
      const nuevoRef = push(ref(rtdb, `usuarios/${activeEmp.id}/periodos_vacaciones`));
      await set(nuevoRef, {
        fecha_inicio: periodoForm.fecha_inicio,
        fecha_fin: periodoForm.fecha_fin,
        dias: diasNum,
        periodo_correspondiente: periodoForm.periodo_correspondiente.trim() || 'Período Vacacional',
        tipo_registro: 'Histórico / Asentado',
        observaciones: periodoForm.observaciones.trim() || 'Registro histórico de vacaciones gozadas',
        registrado_por: user?.nombre_completo || 'Gerencia',
        fecha_registro: new Date().toISOString()
      });

      // Recalcular total de días tomados
      const periodosActuales = getPeriodosVacaciones(activeEmp);
      const baseTomados = periodosActuales.length > 0
        ? periodosActuales.reduce((acc, p) => acc + Number(p.dias || 0), 0)
        : Number(activeEmp?.dias_vacaciones_tomados || 0);
      const totalTomados = baseTomados + diasNum;

      await update(ref(rtdb, `usuarios/${activeEmp.id}`), {
        dias_vacaciones_tomados: Number(totalTomados.toFixed(1))
      });

      setFormExpediente(prev => ({
        ...prev,
        dias_vacaciones_tomados: Number(totalTomados.toFixed(1))
      }));

      toast.success(`Período de vacaciones registrado exitosamente (${diasNum} días auditados)`);
      setIsPeriodoModalOpen(false);
    } catch (err) {
      toast.error('Error al registrar período: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  const handleConfirmarEliminarPeriodo = async () => {
    if (savingAction || !selectedExpediente || !periodoAEliminar) return;
    const activeEmp = usuarios.find(u => u.id === selectedExpediente.id) || selectedExpediente;

    setSavingAction(true);
    try {
      await remove(ref(rtdb, `usuarios/${activeEmp.id}/periodos_vacaciones/${periodoAEliminar.id}`));

      // Recalcular total sin el período eliminado
      const periodosActuales = getPeriodosVacaciones(activeEmp).filter(p => p.id !== periodoAEliminar.id);
      const totalTomados = periodosActuales.reduce((acc, p) => acc + Number(p.dias || 0), 0);

      await update(ref(rtdb, `usuarios/${activeEmp.id}`), {
        dias_vacaciones_tomados: Number(totalTomados.toFixed(1))
      });

      setFormExpediente(prev => ({
        ...prev,
        dias_vacaciones_tomados: Number(totalTomados.toFixed(1))
      }));

      toast.success('Período de vacaciones eliminado y días reintegrados al saldo disponible');
      setPeriodoAEliminar(null);
    } catch (err) {
      toast.error('Error al eliminar período: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  // Pase de asistencia rápido (Marcar todos presentes)
  const handleMarcarTodosPresentes = async () => {
    if (savingAction) return;
    const empleadosSucursal = usuarios.filter(u => u.estado === 'Activo' && (u.id_sucursal === sucursal || !u.id_sucursal));
    const ok = await confirm({
      title: '¿Marcar todos como Presentes?',
      message: `Se sobrescribirán los registros de asistencia del ${formatDateNI(fechaAsistencia)} para ${empleadosSucursal.length} colaborador(es) de esta sucursal (08:00 AM - 05:00 PM).`,
      confirmText: 'Sí, marcar todos',
      cancelText: 'Cancelar',
      isDanger: false
    });
    if (!ok) return;

    setSavingAction(true);
    try {
      const horaActual = '08:00 AM';

      for (const emp of empleadosSucursal) {
        const asisRef = ref(rtdb, `asistencia/${sucursal}/${fechaAsistencia}/${emp.id}`);
        await set(asisRef, {
          id_empleado: emp.id,
          nombre_empleado: emp.nombre_completo,
          fecha: fechaAsistencia,
          hora_entrada: horaActual,
          hora_salida: '05:00 PM',
          estado: 'Presente',
          notas: 'Pase general de asistencia',
          registrado_por: user?.nombre_completo || 'Gerencia'
        });
      }
      await logSystemAudit({
        modulo: 'RRHH / Asistencia',
        accion: 'MARCAR_TODOS_PRESENTES',
        referencia: fechaAsistencia,
        sucursal,
        usuario: user?.nombre_completo || 'Gerencia',
        resumen: `Pase general de asistencia (${empleadosSucursal.length} colaboradores marcados Presentes).`
      }).catch(() => {});
      toast.success(`Asistencia registrada para ${empleadosSucursal.length} empleados.`);
    } catch (err) {
      toast.error('Error al registrar asistencia: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  // Cambiar estado individual de asistencia
  const handleUpdateAsistencia = async (empId, empNombre, newEstado) => {
    try {
      const asisRef = ref(rtdb, `asistencia/${sucursal}/${fechaAsistencia}/${empId}`);
      const actual = asistencias[empId] || {};
      await set(asisRef, {
        id_empleado: empId,
        nombre_empleado: empNombre,
        fecha: fechaAsistencia,
        hora_entrada: actual.hora_entrada || (newEstado === 'Presente' ? '08:00 AM' : '--'),
        hora_salida: actual.hora_salida || '05:00 PM',
        estado: newEstado,
        notas: actual.notas || '',
        registrado_por: user?.nombre_completo || 'Gerencia'
      });
      toast.success(`Estado actualizado: ${newEstado}`);
    } catch (err) {
      toast.error('Error: ' + err.message);
    }
  };

  // Helper compartido para registrar la salida real de efectivo / banco / contabilidad al entregar un adelanto o préstamo
  const ejecutarDesembolsoEmpleado = async ({
    deudaId,
    empleadoNombre,
    tipo,
    monto,
    motivo = '',
    sucursalId = 'SUC-01',
    origenDesembolso = 'caja_gerencia',
    idTurno = '',
    idCuentaBancaria = '',
    comprobante = ''
  }) => {
    const numMonto = Number(monto || 0);
    if (!deudaId || numMonto <= 0) {
      throw new Error('Monto o referencia de deuda inválida');
    }

    const nowIso = new Date().toISOString();
    const actor = user?.nombre_completo || user?.usuario || 'Gerencia';
    const cleanMotivo = String(motivo || '').trim();
    const cleanComp = String(comprobante || '').trim();
    let finalBranch = sucursalId || sucursalActiva || 'SUC-01';
    let etiqueta = 'Sin salida de efectivo';
    let idMovimientoContable = null;

    if (origenDesembolso === 'caja_pos') {
      const turno = turnosAbiertos.find(t => t.id === idTurno);
      if (!turno) {
        throw new Error('Selecciona una caja POS abierta para descontar el efectivo');
      }
      finalBranch = turno.sucursal || finalBranch;
      const movKey = push(ref(rtdb, `turnos_caja/${turno.id}/movimientos`)).key;
      const tipoMovCaja = tipo === 'Adelanto' ? 'Adelanto de Salario' : `${tipo} a Empleado`;
      const motivoMov = `${tipo} a ${empleadoNombre}${cleanMotivo ? `: ${cleanMotivo}` : ''}`;

      const movData = {
        id: movKey,
        id_turno: turno.id,
        numero_turno: turno.numero_turno || 'N/A',
        sucursal: finalBranch,
        fecha: nowIso,
        sentido: 'egreso',
        tipo: tipoMovCaja,
        moneda: 'NIO',
        monto: numMonto,
        tipo_cambio: 1,
        monto_cordobas: numMonto,
        autorizado_por: actor,
        recibido_por: empleadoNombre,
        cajero: turno.cajero_nombre || actor,
        motivo: motivoMov,
        id_deuda_empleado: deudaId
      };

      await set(ref(rtdb, `turnos_caja/${turno.id}/movimientos/${movKey}`), movData);
      await set(ref(rtdb, `movimientos_caja/${movKey}`), movData);
      await recalculateTurnoTotals(turno.id);

      const contRef = push(ref(rtdb, 'movimientos_contables'));
      idMovimientoContable = contRef.key;
      const conceptoCont = `${tipoMovCaja} - ${empleadoNombre} (Caja ${turno.numero_turno || turno.codigo_caja || 'POS'})${cleanMotivo ? ` | ${cleanMotivo}` : ''}`;
      await set(contRef, {
        fecha: nowIso,
        sucursal: finalBranch,
        tipo: 'Egreso',
        categoria: 'Nómina y Adelantos de Salario',
        concepto: conceptoCont,
        descripcion: conceptoCont,
        monto: numMonto,
        metodo_pago: 'Efectivo',
        numero_comprobante: cleanComp || turno.numero_turno || movKey,
        beneficiario: empleadoNombre,
        id_referencia: deudaId,
        id_movimiento_caja: movKey,
        id_turno: turno.id,
        id_caja: turno.id_caja || null,
        cajero: turno.cajero_nombre || actor,
        autorizado_por: actor,
        usuario: actor
      });

      etiqueta = `Caja POS (${turno.numero_turno || turno.codigo_caja || 'Turno'})`;
    } else if (origenDesembolso === 'banco') {
      const cuenta = cuentasBancarias.find(c => c.id === idCuentaBancaria);
      if (!cuenta) {
        throw new Error('Selecciona una cuenta bancaria válida');
      }
      let saldoAnt = Number(cuenta.saldo_actual ?? cuenta.saldo_inicial ?? 0);
      let saldoPost = saldoAnt - numMonto;
      await runTransaction(ref(rtdb, `cuentas_bancarias/${cuenta.id}/saldo_actual`), (currentSaldo) => {
        const base = Number(currentSaldo ?? cuenta.saldo_actual ?? cuenta.saldo_inicial ?? 0);
        saldoAnt = base;
        saldoPost = Number((base - numMonto).toFixed(2));
        return saldoPost;
      });

      const bancoLabel = cuenta.alias || cuenta.nombre_banco || cuenta.banco || 'Banco';
      const conceptoBanco = `${tipo} a ${empleadoNombre}${cleanMotivo ? `: ${cleanMotivo}` : ''}`;

      const movBanRef = push(ref(rtdb, 'movimientos_bancarios'));
      await set(movBanRef, {
        id_cuenta: cuenta.id,
        nombre_cuenta: bancoLabel,
        banco: cuenta.banco || bancoLabel,
        moneda: cuenta.moneda || 'NIO',
        fecha: nowIso,
        tipo: 'Egreso',
        razon_movimiento: 'Nómina y Adelantos de Salario',
        concepto: conceptoBanco,
        monto: numMonto,
        referencia_bancaria: cleanComp || 'N/A',
        comprobante_relacionado: cleanComp || 'N/A',
        saldo_anterior: saldoAnt,
        saldo_posterior: saldoPost,
        beneficiario_o_depositante: empleadoNombre,
        usuario: actor,
        sucursal: finalBranch,
        notas: `Desembolso por ${tipo} a colaborador`
      });

      const contRef = push(ref(rtdb, 'movimientos_contables'));
      idMovimientoContable = contRef.key;
      await set(contRef, {
        fecha: nowIso,
        sucursal: finalBranch,
        tipo: 'Egreso',
        categoria: 'Nómina y Adelantos de Salario',
        concepto: `${tipo} a ${empleadoNombre} (Banco: ${bancoLabel})${cleanMotivo ? ` | ${cleanMotivo}` : ''}`,
        monto: numMonto,
        metodo_pago: 'Transferencia',
        id_cuenta_bancaria: cuenta.id,
        id_movimiento_bancario: movBanRef.key,
        nombre_cuenta_bancaria: bancoLabel,
        numero_comprobante: cleanComp || 'TRANSF',
        beneficiario: empleadoNombre,
        id_referencia: deudaId,
        usuario: actor
      });

      etiqueta = `Banco: ${bancoLabel}`;
    } else if (origenDesembolso === 'caja_gerencia') {
      const contRef = push(ref(rtdb, 'movimientos_contables'));
      idMovimientoContable = contRef.key;
      const conceptoGer = `${tipo} a ${empleadoNombre} (Caja General Gerencia)${cleanMotivo ? ` | ${cleanMotivo}` : ''}`;
      await set(contRef, {
        fecha: nowIso,
        sucursal: finalBranch,
        tipo: 'Egreso',
        categoria: 'Nómina y Adelantos de Salario',
        concepto: conceptoGer,
        monto: numMonto,
        metodo_pago: 'Efectivo',
        numero_comprobante: cleanComp || 'GERENCIA',
        beneficiario: empleadoNombre,
        id_referencia: deudaId,
        usuario: actor
      });

      etiqueta = 'Caja General Gerencia';
    } else {
      etiqueta = tipo === 'Crédito' ? 'Crédito de producto (sin salida)' : 'Sin salida de efectivo';
    }

    await update(ref(rtdb, `deudas_empleados/${deudaId}`), {
      desembolso_registrado: origenDesembolso !== 'sin_desembolso',
      desembolso_origen: origenDesembolso,
      desembolso_etiqueta: etiqueta,
      id_turno_desembolso: origenDesembolso === 'caja_pos' ? idTurno : null,
      id_cuenta_bancaria_desembolso: origenDesembolso === 'banco' ? idCuentaBancaria : null,
      id_movimiento_contable: idMovimientoContable,
      fecha_desembolso: origenDesembolso !== 'sin_desembolso' ? nowIso : null,
      sucursal: finalBranch,
      aprobado_por: actor
    });

    return etiqueta;
  };

  const getDefaultDesembolsoState = (tipo, branchHint = 'SUC-01') => {
    const branch = branchHint || sucursalActiva || 'SUC-01';
    const matchingTurno = turnosAbiertos.find(t => getDocBranch(t) === branch) || turnosAbiertos[0] || null;
    const defaultBanco = cuentasBancarias[0] || null;
    const defaultOrigen = tipo === 'Crédito'
      ? 'sin_desembolso'
      : (matchingTurno ? 'caja_pos' : 'caja_gerencia');

    return {
      sucursal: matchingTurno?.sucursal || branch,
      origen_desembolso: defaultOrigen,
      id_turno: matchingTurno?.id || '',
      id_cuenta_bancaria: defaultBanco?.id || '',
      comprobante: ''
    };
  };

  const openAbonoDeudaModal = (ad) => {
    const saldo = Number(ad.saldo_pendiente || 0);
    setAbonoDeuda(ad);
    setAbonoDeudaForm({
      monto: saldo > 0 ? saldo.toFixed(2) : '',
      metodo_pago: 'Efectivo',
      destino_efectivo: '',
      id_turno: '',
      id_cuenta_bancaria: cuentasBancarias[0]?.id || '',
      referencia: '',
      observacion: ''
    });
  };

  const handleSaveAbonoDeuda = async (e) => {
    e.preventDefault();
    if (!abonoDeuda || abonoDeudaSubmitting) return;
    const monto = Number(abonoDeudaForm.monto);
    const normMetodo = normalizePaymentMethod(abonoDeudaForm.metodo_pago);
    const esEfectivo = normMetodo === 'Efectivo';
    const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
    const selectableTurnos = getSelectableTurnos(turnosTodos, { includeClosedDays: isAdminOrSuper ? 14 : 0 });

    if (!monto || monto <= 0) return toast.error('Ingresa un monto mayor a 0.');
    if (monto > Number(abonoDeuda.saldo_pendiente || 0) + 0.009) {
      return toast.error('El monto no puede superar el saldo pendiente.');
    }
    if (esEfectivo && !abonoDeudaForm.destino_efectivo) {
      return toast.error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
    }
    if (esEfectivo && abonoDeudaForm.destino_efectivo === 'caja_pos' && !abonoDeudaForm.id_turno) {
      return toast.error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
    }
    if (esBancario && !abonoDeudaForm.id_cuenta_bancaria) {
      return toast.error('Selecciona la cuenta bancaria donde ingresó el pago.');
    }

    const empObj = usuarios.find(u => u.id === abonoDeuda.id_empleado);
    const empName = abonoDeuda.nombre_empleado || empObj?.nombre_completo || 'Empleado';
    const turnoObj = esEfectivo && abonoDeudaForm.destino_efectivo === 'caja_pos'
      ? selectableTurnos.find(t => t.id === abonoDeudaForm.id_turno) || null
      : null;
    const cuentaObj = esBancario
      ? cuentasBancarias.find(c => c.id === abonoDeudaForm.id_cuenta_bancaria) || null
      : null;

    setAbonoDeudaSubmitting(true);
    const toastId = toast.loading('Registrando devolución / abono...');
    try {
      const res = await payEmployeeDebt({
        deuda: abonoDeuda,
        empleadoNombre: empName,
        monto,
        metodoPago: abonoDeudaForm.metodo_pago,
        destinoEfectivo: abonoDeudaForm.destino_efectivo,
        turnoObj,
        cuentaBancariaObj: cuentaObj,
        referencia: abonoDeudaForm.referencia,
        observacion: abonoDeudaForm.observacion,
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        sucursal: abonoDeuda.sucursal || empObj?.id_sucursal || sucursalActiva || 'SUC-01'
      });
      toast.success(
        res.nuevoSaldo <= 0.009
          ? `Deuda de ${empName} liquidada totalmente`
          : `Abono de C$ ${monto.toFixed(2)} registrado. Nuevo saldo: C$ ${res.nuevoSaldo.toFixed(2)}`,
        { id: toastId }
      );
      setAbonoDeuda(null);
    } catch (err) {
      toast.error('Error al registrar abono: ' + err.message, { id: toastId });
    } finally {
      setAbonoDeudaSubmitting(false);
    }
  };

  const openEditDeudaModal = (ad) => {
    const emp = usuarios.find(u => u.id === ad.id_empleado);
    setEditingDeuda(ad);
    setEditDeudaForm({
      id_empleado: ad.id_empleado || '',
      tipo: ad.tipo || 'Adelanto',
      monto_total: String(ad.monto_total ?? ''),
      cuota_por_pago: String(ad.cuota_por_pago ?? ''),
      saldo_pendiente: String(ad.saldo_pendiente ?? ''),
      sucursal: ad.sucursal || emp?.id_sucursal || 'SUC-01',
      motivo: ad.motivo || '',
      estado: ad.estado || 'Activo'
    });
  };

  const handleSaveEditDeuda = async (e) => {
    e.preventDefault();
    if (savingAction || !editingDeuda || user?.rol !== 'SuperAdmin') return;
    const montoTotal = round2(parseDecimalInput(editDeudaForm.monto_total));
    const cuotaPago = round2(parseDecimalInput(editDeudaForm.cuota_por_pago) || 0);
    const saldoPend = round2(parseDecimalInput(editDeudaForm.saldo_pendiente));
    if (!Number.isFinite(montoTotal) || montoTotal <= 0 || !Number.isFinite(saldoPend) || saldoPend < 0) {
      return toast.error('Verifica el monto original y saldo pendiente');
    }
    if (saldoPend > montoTotal + 0.009) {
      return toast.error('El saldo pendiente no puede superar el monto original');
    }
    if (editingDeuda.desembolso_registrado && Math.abs(montoTotal - round2(Number(editingDeuda.monto_total || 0))) > 0.009) {
      return toast.error('No se puede cambiar el monto original de una deuda ya desembolsada. Elimina y vuelve a registrarla.');
    }
    setSavingAction(true);
    try {
      const emp = usuarios.find(u => u.id === editDeudaForm.id_empleado);
      await update(ref(rtdb, `deudas_empleados/${editingDeuda.id}`), {
        id_empleado: editDeudaForm.id_empleado,
        nombre_empleado: emp?.nombre_completo || editingDeuda.nombre_empleado || '',
        tipo: editDeudaForm.tipo,
        monto_total: montoTotal,
        cuota_por_pago: cuotaPago,
        saldo_pendiente: saldoPend,
        sucursal: editDeudaForm.sucursal,
        motivo: editDeudaForm.motivo.trim(),
        estado: saldoPend <= 0 ? 'Pagado' : editDeudaForm.estado,
        editado_por: user?.nombre_completo || 'SuperAdmin',
        fecha_edicion: new Date().toISOString()
      });
      await logSystemAudit({
        modulo: 'RRHH / Deudas',
        accion: 'EDITAR_DEUDA_EMPLEADO',
        entidadId: editingDeuda.id,
        referencia: emp?.nombre_completo || editingDeuda.nombre_empleado || '',
        sucursal: editDeudaForm.sucursal,
        usuario: user?.nombre_completo || 'SuperAdmin',
        monto: saldoPend,
        resumen: `Deuda editada (${editDeudaForm.tipo}): total=${montoTotal.toFixed(2)}, saldo=${saldoPend.toFixed(2)}.`
      }).catch(() => {});
      toast.success('Deuda de empleado corregida correctamente');
      setEditingDeuda(null);
    } catch (err) {
      toast.error('Error al actualizar deuda: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  const handleDeleteDeudaSuperAdmin = async (ad) => {
    if (user?.rol !== 'SuperAdmin') return;
    const empName = ad.nombre_empleado || usuarios.find(u => u.id === ad.id_empleado)?.nombre_completo || 'Empleado';
    const motivo = await confirmWithReason({
      title: '¿Eliminar Deuda / Adelanto de Empleado?',
      message: `Se eliminará el registro de ${ad.tipo} por C$ ${Number(ad.monto_total || 0).toFixed(2)} para "${empName}".\n\nSi este adelanto ya descontó dinero en Caja POS, Banco o Contabilidad, también se revertirá automáticamente y quedará registrado en Auditoría.`,
      confirmText: 'Sí, Eliminar y Revertir',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    const toastId = toast.loading('Eliminando deuda y revirtiendo saldos...');
    try {
      const res = await reverseAndDeleteEmployeeDebt(ad, user?.nombre_completo || 'SuperAdmin', motivo);
      const revTxt = (res.reversedCash > 0 || res.reversedBank > 0)
        ? ` (Caja: C$ ${res.reversedCash.toFixed(2)}, Banco: C$ ${res.reversedBank.toFixed(2)})`
        : '';
      toast.success(`Registro eliminado y auditado${revTxt}`, { id: toastId });
    } catch (err) {
      toast.error('No se pudo eliminar: ' + err.message, { id: toastId, duration: 6000 });
    }
  };

  const openVincularSalidaModal = (ad) => {
    const emp = usuarios.find(u => u.id === ad.id_empleado);
    const branch = getDocBranch(ad) || emp?.id_sucursal || sucursalActiva || 'SUC-01';
    const defs = getDefaultDesembolsoState(ad.tipo, branch);
    if (defs.origen_desembolso === 'sin_desembolso') {
      defs.origen_desembolso = turnosAbiertos.length > 0 ? 'caja_pos' : 'caja_gerencia';
    }
    setDesembolsoModal({
      mode: 'vincular_deuda',
      deuda: ad,
      empleadoNombre: emp?.nombre_completo || 'Colaborador',
      tipo: ad.tipo,
      monto: Number(ad.monto_total || ad.saldo_pendiente || 0),
      motivo: ad.motivo || '',
      ...defs
    });
  };

  // APROBACIÓN DE SOLICITUDES DE EMPLEADOS
  const handleAprobarSolicitud = async (sol) => {
    if (sol.tipo === 'Vacaciones') {
      if (savingAction) return;
      setSavingAction(true);
      try {
        await update(ref(rtdb, `solicitudes_empleados/${sol.id}`), {
          estado: 'Aprobada',
          fecha_resolucion: new Date().toISOString(),
          resuelta_por: user?.nombre_completo || 'Gerencia'
        });

        const emp = usuarios.find(u => u.id === sol.id_empleado);
        const periodosExistentes = getPeriodosVacaciones(emp);
        const diasSol = Number(sol.dias_solicitados || 0);

        const nuevoPeriodoRef = push(ref(rtdb, `usuarios/${sol.id_empleado}/periodos_vacaciones`));
        await set(nuevoPeriodoRef, {
          fecha_inicio: sol.fecha_inicio || getLocalDateKey(),
          fecha_fin: sol.fecha_fin || sol.fecha_inicio || getLocalDateKey(),
          dias: diasSol,
          periodo_correspondiente: `Solicitud Aprobada (${sol.fecha_inicio || ''} al ${sol.fecha_fin || ''})`,
          tipo_registro: 'Solicitud Aprobada',
          observaciones: sol.motivo ? `Aprobado por gerencia: ${sol.motivo}` : 'Vacaciones aprobadas por Gerencia',
          registrado_por: user?.nombre_completo || 'Gerencia',
          fecha_registro: new Date().toISOString()
        });

        const baseTomados = periodosExistentes.length > 0
          ? periodosExistentes.reduce((sum, p) => sum + Number(p.dias || 0), 0)
          : Number(emp?.dias_vacaciones_tomados || 0);
        const nuevoTotalTomados = baseTomados + diasSol;

        await update(ref(rtdb, `usuarios/${sol.id_empleado}`), {
          dias_vacaciones_tomados: Number(nuevoTotalTomados.toFixed(1))
        });
        await logSystemAudit({
          modulo: 'RRHH / Solicitudes',
          accion: 'APROBAR_VACACIONES',
          entidadId: sol.id,
          referencia: sol.nombre_empleado || sol.id_empleado,
          sucursal: sol.sucursal || emp?.id_sucursal || 'GLOBAL',
          usuario: user?.nombre_completo || 'Gerencia',
          resumen: `Solicitud de vacaciones aprobada: ${diasSol} días (${sol.fecha_inicio} al ${sol.fecha_fin}).`
        }).catch(() => {});
        toast.success(`Vacaciones aprobadas. Se registraron ${diasSol} días en la bitácora del colaborador.`);
      } catch (err) {
        toast.error('Error al aprobar solicitud: ' + err.message);
      } finally {
        setSavingAction(false);
      }
      return;
    }

    // Para Adelanto, Préstamo o Crédito: pedir de dónde sale el dinero antes de aprobar
    const emp = usuarios.find(u => u.id === sol.id_empleado);
    const branch = sol.sucursal || emp?.id_sucursal || sucursalActiva || 'SUC-01';
    const defs = getDefaultDesembolsoState(sol.tipo, branch);
    setDesembolsoModal({
      mode: 'aprobar_solicitud',
      sol,
      empleadoNombre: sol.nombre_empleado || emp?.nombre_completo || 'Colaborador',
      tipo: sol.tipo,
      monto: Number(sol.monto || 0),
      motivo: sol.motivo || '',
      ...defs
    });
  };

  const handleConfirmarDesembolso = async (e) => {
    e.preventDefault();
    if (!desembolsoModal || desembolsoSubmitting) return;

    if (desembolsoModal.origen_desembolso === 'caja_pos' && !desembolsoModal.id_turno) {
      return toast.error('Selecciona una caja POS abierta');
    }
    if (desembolsoModal.origen_desembolso === 'banco' && !desembolsoModal.id_cuenta_bancaria) {
      return toast.error('Selecciona una cuenta bancaria');
    }

    setDesembolsoSubmitting(true);
    try {
      if (desembolsoModal.mode === 'aprobar_solicitud') {
        const sol = desembolsoModal.sol;
        const emp = usuarios.find(u => u.id === sol.id_empleado);
        const montoSol = Number(sol.monto || 0);

        await update(ref(rtdb, `solicitudes_empleados/${sol.id}`), {
          estado: 'Aprobada',
          fecha_resolucion: new Date().toISOString(),
          resuelta_por: user?.nombre_completo || 'Gerencia'
        });

        const deudaRef = push(ref(rtdb, 'deudas_empleados'));
        let motivoDeuda = `Adelanto de salario: ${sol.motivo || ''}`;
        let cuotaMonto = montoSol;
        const cuotas = Number(sol.cuotas_sugeridas) || 1;

        if (sol.tipo === 'Préstamo') {
          cuotaMonto = Number((montoSol / cuotas).toFixed(2));
          motivoDeuda = `Préstamo de dinero (${cuotas} cuotas): ${sol.motivo || ''}`;
        } else if (sol.tipo === 'Crédito') {
          cuotaMonto = Number((montoSol / cuotas).toFixed(2));
          motivoDeuda = `Crédito de producto (${sol.producto_detalle || 'Producto'}): ${sol.motivo || ''}`;
        }

        await set(deudaRef, {
          id_solicitud: sol.id,
          id_producto: sol.id_producto || null,
          id_empleado: sol.id_empleado,
          tipo: sol.tipo,
          monto_total: montoSol,
          saldo_pendiente: montoSol,
          cuota_por_pago: cuotaMonto,
          motivo: motivoDeuda,
          fecha_creacion: new Date().toISOString(),
          sucursal: desembolsoModal.sucursal || sol.sucursal || emp?.id_sucursal || 'SUC-01',
          estado: 'Activo'
        });

        const etiqueta = await ejecutarDesembolsoEmpleado({
          deudaId: deudaRef.key,
          empleadoNombre: desembolsoModal.empleadoNombre,
          tipo: sol.tipo,
          monto: montoSol,
          motivo: sol.motivo || '',
          sucursalId: desembolsoModal.sucursal,
          origenDesembolso: desembolsoModal.origen_desembolso,
          idTurno: desembolsoModal.id_turno,
          idCuentaBancaria: desembolsoModal.id_cuenta_bancaria,
          comprobante: desembolsoModal.comprobante
        });

        toast.success(`${sol.tipo} aprobado y registrado en ${etiqueta}`);
      } else if (desembolsoModal.mode === 'vincular_deuda') {
        const deuda = desembolsoModal.deuda;
        const etiqueta = await ejecutarDesembolsoEmpleado({
          deudaId: deuda.id,
          empleadoNombre: desembolsoModal.empleadoNombre,
          tipo: deuda.tipo,
          monto: Number(deuda.monto_total || deuda.saldo_pendiente || 0),
          motivo: deuda.motivo || '',
          sucursalId: desembolsoModal.sucursal,
          origenDesembolso: desembolsoModal.origen_desembolso,
          idTurno: desembolsoModal.id_turno,
          idCuentaBancaria: desembolsoModal.id_cuenta_bancaria,
          comprobante: desembolsoModal.comprobante
        });

        toast.success(`Salida de dinero vinculada correctamente (${etiqueta})`);
      }

      setDesembolsoModal(null);
    } catch (err) {
      toast.error('Error al procesar desembolso: ' + err.message);
    } finally {
      setDesembolsoSubmitting(false);
    }
  };

  // RECHAZO DE SOLICITUD
  const handleConfirmarRechazo = async () => {
    if (savingAction || !solicitudARechazar) return;
    setSavingAction(true);
    try {
      await update(ref(rtdb, `solicitudes_empleados/${solicitudARechazar.id}`), {
        estado: 'Rechazada',
        fecha_resolucion: new Date().toISOString(),
        resuelta_por: user?.nombre_completo || 'Gerencia',
        observaciones_resolucion: motivoRechazo.trim() || 'No autorizada por gerencia en este momento'
      });
      await logSystemAudit({
        modulo: 'RRHH / Solicitudes',
        accion: 'RECHAZAR_SOLICITUD',
        entidadId: solicitudARechazar.id,
        referencia: solicitudARechazar.nombre_empleado || solicitudARechazar.id_empleado,
        sucursal: solicitudARechazar.sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || 'Gerencia',
        motivo: motivoRechazo.trim() || 'No autorizada por gerencia',
        resumen: `Solicitud de ${solicitudARechazar.tipo} rechazada.`
      }).catch(() => {});
      toast.success('Solicitud rechazada');
      setSolicitudARechazar(null);
      setMotivoRechazo('');
    } catch (err) {
      toast.error('Error: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  // CÁLCULO DE RETENCIÓN IR LABORAL NICARAGUA (Ley 822 - Ley de Concertación Tributaria Art. 23)
  const calcularIrNicaragua = (ingresoBrutoPeriodo, inssLaboralPeriodo, periodicidad = 'Quincenal') => {
    const netoGravable = Math.max(0, Number(ingresoBrutoPeriodo || 0) - Number(inssLaboralPeriodo || 0));
    if (netoGravable <= 0) return 0;

    let factor = 24; // Quincenal por defecto
    if (periodicidad === 'Semanal') factor = 52;
    if (periodicidad === 'Mensual') factor = 12;

    const anual = netoGravable * factor;
    let impuestoAnual = 0;

    if (anual <= 100000) {
      impuestoAnual = 0;
    } else if (anual <= 200000) {
      impuestoAnual = (anual - 100000) * 0.15;
    } else if (anual <= 350000) {
      impuestoAnual = 15000 + ((anual - 200000) * 0.20);
    } else if (anual <= 500000) {
      impuestoAnual = 45000 + ((anual - 350000) * 0.25);
    } else {
      impuestoAnual = 82500 + ((anual - 500000) * 0.30);
    }

    const impuestoPeriodo = Math.max(0, impuestoAnual / factor);
    return Number(impuestoPeriodo.toFixed(2));
  };

  // CÁLCULO DE NÓMINA FLEXIBLE (SEMANAL, QUINCENAL O MENSUAL CON INSS E IR INDEPENDIENTES)
  const calcularNomina = () => {
    if (!fechaInicio || !fechaFin) return toast.error("Seleccione un rango de fechas");
    if (new Date(fechaInicio) > new Date(fechaFin)) return toast.error("Fecha de inicio no puede ser mayor a fecha fin");

    const start = new Date(fechaInicio + 'T00:00:00');
    const end = new Date(fechaFin + 'T23:59:59');

    const empleadosFiltrados = usuarios
      .filter(u => u.estado === 'Activo')
      .filter(emp => {
        if (filtroPeriodicidad === 'coincidentes') {
          return (emp.periodicidad_pago || 'Quincenal') === periodicidadPlanilla;
        }
        return true;
      });

    if (empleadosFiltrados.length === 0) {
      return toast.error(`No hay colaboradores activos con periodicidad "${periodicidadPlanilla}"`);
    }

    const borrador = empleadosFiltrados.map(emp => {
      // Periodicidad del corte de nómina
      const periodicidad = periodicidadPlanilla || emp.periodicidad_pago || 'Quincenal';

      // 1. Salario Base mensual prorrateado según periodicidad del período a liquidar
      const salarioBaseMensual = Number(emp.salario_base) || 0;
      let sueldoBaseProrrateado = 0;
      if (salarioBaseMensual > 0 && (emp.tipo_salario === 'Fijo' || emp.tipo_salario === 'Mixto' || emp.tipo_salario === 'Comisión + Base')) {
        if (periodicidad === 'Semanal') {
          sueldoBaseProrrateado = Number((salarioBaseMensual / 4.3333).toFixed(2));
        } else if (periodicidad === 'Quincenal') {
          sueldoBaseProrrateado = Number((salarioBaseMensual / 2).toFixed(2));
        } else {
          sueldoBaseProrrateado = salarioBaseMensual;
        }
      }

      // 2. Calcular Comisiones en el rango de fechas (Servicios Listos/Completados aún NO liquidados en otra nómina)
      const susOrdenes = ordenes.filter(ot => {
        const otDate = new Date(ot.fecha_finalizacion || ot.fecha_creacion || 0);
        const estaFinalizada = ot.estado === 'Listo' || ot.estado === 'Completado';
        const yaPagadaEnOtra = Boolean(ot.id_nomina && ot.id_nomina !== editingNomina?.id);
        return ot.id_mecanico === emp.id && otDate >= start && otDate <= end && estaFinalizada && !yaPagadaEnOtra;
      });
      const totalComisiones = susOrdenes.reduce((sum, ot) => {
        const comisionMonto = Number(ot.comision_mecanico_monto) || 
          (Number(ot.total_servicios || 0) * (Number(ot.comision_mecanico_porcentaje || emp.porcentaje_comision || 50) / 100));
        return sum + comisionMonto;
      }, 0);

      // 3. Cálculo de INSS Laboral (7%) configurable independiente por empleado
      // Para mecánicos: sobre salario base si lo tiene (>0), de lo contrario sobre comisiones
      const cotizaInss = Boolean(emp.aplica_inss && deducirInssGlobal);
      let baseInss = 0;
      const baseCalculoModo = emp.base_calculo_inss || (sueldoBaseProrrateado > 0 ? 'salario_base' : 'comisiones');
      if (cotizaInss) {
        if (baseCalculoModo === 'salario_base') {
          baseInss = sueldoBaseProrrateado > 0 ? sueldoBaseProrrateado : totalComisiones;
        } else if (baseCalculoModo === 'comisiones') {
          baseInss = totalComisiones;
        } else if (baseCalculoModo === 'ambos') {
          baseInss = sueldoBaseProrrateado + totalComisiones;
        }
      }
      const inssLaboral = cotizaInss ? Number((baseInss * 0.07).toFixed(2)) : 0;

      // 4. Cálculo de Retención Salarial IR configurable independiente por empleado
      const aplicaIr = Boolean(emp.aplica_ir && deducirIrGlobal);
      const totalIngresoBruto = sueldoBaseProrrateado + totalComisiones;
      const irLaboral = aplicaIr ? calcularIrNicaragua(totalIngresoBruto, inssLaboral, periodicidad) : 0;

      // 5. Obtener deudas activas que tengan saldo pendiente
      const susDeudas = deudas.filter(d => d.id_empleado === emp.id && d.estado === 'Activo' && d.saldo_pendiente > 0);
      const detallesDeducciones = susDeudas.map(d => {
        const aDeducir = Math.min(Number(d.cuota_por_pago), Number(d.saldo_pendiente));
        return {
          id_deuda: d.id,
          tipo: d.tipo,
          motivo: d.motivo,
          monto_deducido: aDeducir
        };
      });
      const totalDeudas = detallesDeducciones.reduce((sum, d) => sum + d.monto_deducido, 0);

      // 6. Total Deducciones y Salario Neto Final
      const bonosExtra = 0;
      const otrosDescuentos = 0;
      const totalDeducciones = totalDeudas + inssLaboral + irLaboral + otrosDescuentos;
      const netoPagar = Math.max(0, totalIngresoBruto + bonosExtra - totalDeducciones);

      return {
        id_empleado: emp.id,
        nombre: emp.nombre_completo,
        tipo_salario: emp.tipo_salario || 'Comisión',
        periodicidad,
        salario_base_mensual: salarioBaseMensual,
        sueldo_base: sueldoBaseProrrateado,
        comisiones: totalComisiones,
        bonos_extra: bonosExtra,
        aplica_inss: cotizaInss,
        base_calculo_inss: baseCalculoModo,
        inss_laboral: inssLaboral,
        aplica_ir: aplicaIr,
        ir: irLaboral,
        deducciones_deudas: totalDeudas,
        otros_descuentos: otrosDescuentos,
        deducciones: totalDeducciones,
        detalles_deducciones: detallesDeducciones,
        ordenes_ids: susOrdenes.map(ot => ot.id).filter(Boolean),
        nota_ajuste: '',
        neto: Number(netoPagar.toFixed(2))
      };
    });

    setEditingNomina(null);
    setNominaBorrador(borrador);
    toast.success("Cálculo preliminar generado — puedes sumar bonos, descontar o ajustar antes de aprobar");
  };

  const recalcNominaLine = (line) => {
    const sueldo = Number(line.sueldo_base || 0);
    const com = Number(line.comisiones || 0);
    const bonos = Number(line.bonos_extra || 0);
    const inss = Number(line.inss_laboral || 0);
    const ir = Number(line.ir || 0);
    const deudasDed = Number(line.deducciones_deudas || 0);
    const otrosDesc = Number(line.otros_descuentos || 0);
    const totalIngreso = sueldo + com + bonos;
    const totalDed = deudasDed + inss + ir + otrosDesc;
    return {
      ...line,
      deducciones: Math.round(totalDed * 100) / 100,
      neto: Math.max(0, Math.round((totalIngreso - totalDed) * 100) / 100)
    };
  };

  const handleBorradorFieldChange = (id_empleado, field, val) => {
    setNominaBorrador(prev => prev.map(line => {
      if (line.id_empleado !== id_empleado) return line;

      if (field === 'nota_ajuste') {
        return { ...line, nota_ajuste: val };
      }

      const numValRaw = Math.max(0, parseDecimalInput(val) || 0);
      const maxDeudaSaldo = field === 'deducciones_deudas'
        ? round2(
            deudas
              .filter(d => d.id_empleado === id_empleado && d.estado === 'Activo' && Number(d.saldo_pendiente || 0) > 0)
              .reduce((s, d) => s + Number(d.saldo_pendiente || 0), 0)
          )
        : null;
      const numVal = (field === 'deducciones_deudas' && maxDeudaSaldo !== null)
        ? Math.min(numValRaw, maxDeudaSaldo)
        : numValRaw;
      const updated = { ...line, [field]: numVal };

      // Si se modificó sueldo base, comisiones o bonos extra, recalcular INSS e IR si están activos
      if (field === 'sueldo_base' || field === 'comisiones' || field === 'bonos_extra') {
        if (updated.aplica_inss && field !== 'bonos_extra') {
          const base = updated.base_calculo_inss === 'salario_base'
            ? (updated.sueldo_base > 0 ? updated.sueldo_base : updated.comisiones)
            : updated.base_calculo_inss === 'comisiones'
            ? updated.comisiones
            : (updated.sueldo_base + updated.comisiones);
          updated.inss_laboral = round2(base * 0.07);
        }
        if (updated.aplica_ir) {
          const totalIngIr = Number(updated.sueldo_base || 0) + Number(updated.comisiones || 0) + Number(updated.bonos_extra || 0);
          updated.ir = calcularIrNicaragua(totalIngIr, updated.inss_laboral || 0, line.periodicidad);
        }
      }

      // Si se ajustó manualmente el descuento de deudas, distribuirlo proporcionalmente en detalles_deducciones
      if (field === 'deducciones_deudas' && Array.isArray(updated.detalles_deducciones) && updated.detalles_deducciones.length > 0) {
        if (numVal <= 0) {
          updated.detalles_deducciones = updated.detalles_deducciones.map(d => ({ ...d, monto_deducido: 0 }));
        } else {
          const prevSum = updated.detalles_deducciones.reduce((s, d) => s + Number(d.monto_deducido || 0), 0);
          let remaining = numVal;
          updated.detalles_deducciones = updated.detalles_deducciones.map((d, idx, arr) => {
            if (idx === arr.length - 1) {
              return { ...d, monto_deducido: Math.max(0, Math.round(remaining * 100) / 100) };
            }
            const share = prevSum > 0
              ? Math.round((Number(d.monto_deducido || 0) / prevSum) * numVal * 100) / 100
              : Math.round((numVal / arr.length) * 100) / 100;
            remaining -= share;
            return { ...d, monto_deducido: Math.max(0, share) };
          });
        }
      }

      return recalcNominaLine(updated);
    }));
  };

  const handleRemoveLineFromBorrador = (id_empleado) => {
    setNominaBorrador(prev => prev.filter(l => l.id_empleado !== id_empleado));
  };

  const handleToggleBorradorInss = (id_empleado) => {
    setNominaBorrador(prev => prev.map(line => {
      if (line.id_empleado !== id_empleado) return line;
      const newAplica = !line.aplica_inss;
      let newInss = 0;
      if (newAplica) {
        const base = line.base_calculo_inss === 'salario_base' 
          ? (line.sueldo_base > 0 ? line.sueldo_base : line.comisiones)
          : line.base_calculo_inss === 'comisiones' 
          ? line.comisiones
          : (line.sueldo_base + line.comisiones);
        newInss = Number((base * 0.07).toFixed(2));
      }
      const totalIngreso = Number(line.sueldo_base || 0) + Number(line.comisiones || 0) + Number(line.bonos_extra || 0);
      const newIr = line.aplica_ir ? calcularIrNicaragua(totalIngreso, newInss, line.periodicidad) : line.ir;
      return recalcNominaLine({ ...line, aplica_inss: newAplica, inss_laboral: newInss, ir: newIr });
    }));
  };

  const handleCycleBorradorBaseInss = (id_empleado) => {
    setNominaBorrador(prev => prev.map(line => {
      if (line.id_empleado !== id_empleado) return line;
      const nextBase = line.base_calculo_inss === 'salario_base' ? 'comisiones'
        : line.base_calculo_inss === 'comisiones' ? 'ambos'
        : 'salario_base';

      let newInss = line.inss_laboral;
      if (line.aplica_inss) {
        const base = nextBase === 'salario_base'
          ? (line.sueldo_base > 0 ? line.sueldo_base : line.comisiones)
          : nextBase === 'comisiones'
          ? line.comisiones
          : (line.sueldo_base + line.comisiones);
        newInss = Number((base * 0.07).toFixed(2));
      }

      const totalIngreso = Number(line.sueldo_base || 0) + Number(line.comisiones || 0) + Number(line.bonos_extra || 0);
      const newIr = line.aplica_ir ? calcularIrNicaragua(totalIngreso, newInss, line.periodicidad) : line.ir;
      return recalcNominaLine({ ...line, base_calculo_inss: nextBase, inss_laboral: newInss, ir: newIr });
    }));
  };

  const handleToggleBorradorIr = (id_empleado) => {
    setNominaBorrador(prev => prev.map(line => {
      if (line.id_empleado !== id_empleado) return line;
      const newAplica = !line.aplica_ir;
      const totalIngreso = Number(line.sueldo_base || 0) + Number(line.comisiones || 0) + Number(line.bonos_extra || 0);
      const newIr = newAplica ? calcularIrNicaragua(totalIngreso, line.inss_laboral || 0, line.periodicidad) : 0;
      return recalcNominaLine({ ...line, aplica_ir: newAplica, ir: newIr });
    }));
  };

  const handleOpenEditNomina = (nom) => {
    const normalizedLines = (Array.isArray(nom.detalles) ? nom.detalles : []).map((l) => recalcNominaLine({
      ...l,
      sueldo_base: Number(l.sueldo_base || 0),
      comisiones: Number(l.comisiones || 0),
      bonos_extra: Number(l.bonos_extra || 0),
      inss_laboral: Number(l.inss_laboral || 0),
      ir: Number(l.ir || 0),
      deducciones_deudas: Number(l.deducciones_deudas || 0),
      otros_descuentos: Number(l.otros_descuentos || 0),
      nota_ajuste: l.nota_ajuste || '',
      detalles_deducciones: Array.isArray(l.detalles_deducciones) ? l.detalles_deducciones : []
    }));

    setEditingNomina(nom);
    setFechaInicio(nom.fecha_inicio || '');
    setFechaFin(nom.fecha_fin || '');
    setPeriodicidadPlanilla(nom.periodicidad || 'Quincenal');
    setNominaBorrador(normalizedLines);
    setViewingNomina(null);
    setActiveTab('generar');
  };

  const handleCancelEditNomina = () => {
    setEditingNomina(null);
    setNominaBorrador(null);
  };

  const guardarNomina = async (modo = 'aprobar') => {
    if (!nominaBorrador || nominaBorrador.length === 0 || savingNomina) return;

    const totalPlanilla = nominaBorrador.reduce((sum, l) => sum + Number(l.neto || 0), 0);
    const isRectifyingApproved = Boolean(editingNomina && (!editingNomina.estado || editingNomina.estado === 'Aprobada'));
    const effectiveMode = modo === 'borrador' ? 'borrador' : (isRectifyingApproved ? 'rectificar_aprobada' : 'aprobar');

    if (effectiveMode !== 'borrador') {
      const ok = await confirm({
        title: effectiveMode === 'rectificar_aprobada' ? '¿Guardar rectificación de planilla?' : '¿Aprobar y pagar esta nómina?',
        message: effectiveMode === 'rectificar_aprobada'
          ? `Se actualizará la planilla (${formatDateNI(fechaInicio)} al ${formatDateNI(fechaFin)}) por C$ ${totalPlanilla.toFixed(2)}, ajustando automáticamente los saldos de deudas y el asiento en Contabilidad.`
          : `Se aprobará la planilla (${formatDateNI(fechaInicio)} al ${formatDateNI(fechaFin)}) por C$ ${totalPlanilla.toFixed(2)}, se descontarán las deudas indicadas y se registrará el egreso en Contabilidad.`,
        confirmText: effectiveMode === 'rectificar_aprobada' ? 'Sí, Rectificar' : 'Sí, Aprobar y Pagar',
        cancelText: 'Cancelar',
        isDanger: false,
        type: 'warning'
      });
      if (!ok) return;
    }

    setSavingNomina(true);
    try {
      await saveOrRectifyPayroll({
        nominaId: editingNomina?.id || null,
        previousNomina: editingNomina || null,
        payload: {
          fecha_inicio: fechaInicio,
          fecha_fin: fechaFin,
          periodicidad: periodicidadPlanilla,
          detalles: nominaBorrador
        },
        mode: effectiveMode,
        usuarioNombre: user?.nombre_completo || 'Gerencia RRHH'
      });

      toast.success(
        effectiveMode === 'borrador'
          ? 'Borrador de nómina guardado para revisión'
          : (effectiveMode === 'rectificar_aprobada'
            ? 'Planilla rectificada y sincronizada con deudas y Contabilidad'
            : 'Nómina aprobada, pagada y deducciones aplicadas')
      );
      setNominaBorrador(null);
      setEditingNomina(null);
      setFechaInicio('');
      setFechaFin('');
      setActiveTab('historial');
    } catch (error) {
      toast.error("Error al guardar nómina: " + error.message);
    } finally {
      setSavingNomina(false);
    }
  };

  const handleApproveDraftNomina = async (nom) => {
    if (!isAdminOrSuper || !nom || nom.estado !== 'Borrador') return;
    const ok = await confirm({
      title: '¿Aprobar y pagar este borrador de nómina?',
      message: `Período: ${formatDateNI(nom.fecha_inicio)} al ${formatDateNI(nom.fecha_fin)}\nTotal a pagar: C$ ${Number(nom.total_pagado || 0).toFixed(2)}\n\nSe registrará en Contabilidad y se descontarán las deudas indicadas.`,
      confirmText: 'Sí, Aprobar y Pagar',
      cancelText: 'Cancelar',
      isDanger: false,
      type: 'warning'
    });
    if (!ok) return;
    const toastId = toast.loading('Aprobando nómina...');
    try {
      await saveOrRectifyPayroll({
        nominaId: nom.id,
        previousNomina: nom,
        payload: {
          fecha_inicio: nom.fecha_inicio,
          fecha_fin: nom.fecha_fin,
          periodicidad: nom.periodicidad || 'Quincenal',
          detalles: nom.detalles || []
        },
        mode: 'aprobar',
        usuarioNombre: user?.nombre_completo || 'Gerencia RRHH'
      });
      toast.success('Nómina aprobada y pagada correctamente', { id: toastId });
    } catch (err) {
      toast.error('Error al aprobar nómina: ' + err.message, { id: toastId });
    }
  };

  const handleDeleteNomina = async (nom) => {
    if (!isAdminOrSuper || !nom) return;
    const wasApproved = !nom.estado || nom.estado === 'Aprobada';
    const motivo = await confirmWithReason({
      title: '¿Eliminar planilla de nómina?',
      message: wasApproved
        ? `¿Seguro que deseas eliminar la planilla del ${formatDateNI(nom.fecha_inicio)} al ${formatDateNI(nom.fecha_fin)} (C$ ${Number(nom.total_pagado || 0).toFixed(2)})?\n\nEsta acción revertirá automáticamente:\n• Las deudas/adelantos descontados a los empleados\n• El egreso vinculado en el Libro Diario contable\n• Y quedará guardada en la Bitácora de Auditoría.`
        : `¿Seguro que deseas eliminar el borrador de planilla del ${formatDateNI(nom.fecha_inicio)} al ${formatDateNI(nom.fecha_fin)}?`,
      confirmText: 'Sí, Eliminar Planilla',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    const toastId = toast.loading('Eliminando planilla y revirtiendo saldos...');
    try {
      await reverseAndDeletePayroll(nom, user?.nombre_completo || 'SuperAdmin', motivo);
      toast.success('Planilla eliminada y saldos revertidos correctamente', { id: toastId });
      if (viewingNomina?.id === nom.id) setViewingNomina(null);
      if (editingNomina?.id === nom.id) handleCancelEditNomina();
    } catch (err) {
      toast.error('Error al eliminar planilla: ' + err.message, { id: toastId });
    }
  };

  const guardarDeudaManual = async (e) => {
    e.preventDefault();
    if (!deudaForm.id_empleado || !deudaForm.monto_total || !deudaForm.cuota_por_pago) {
      return toast.error("Complete los campos obligatorios");
    }
    if (deudaForm.origen_desembolso === 'caja_pos' && !deudaForm.id_turno) {
      return toast.error("Seleccione una caja POS abierta para descontar la salida");
    }
    if (deudaForm.origen_desembolso === 'banco' && !deudaForm.id_cuenta_bancaria) {
      return toast.error("Seleccione una cuenta bancaria para descontar la salida");
    }

    try {
      const emp = usuarios.find(u => u.id === deudaForm.id_empleado);
      const empName = emp?.nombre_completo || 'Colaborador';
      const newDeudaRef = push(ref(rtdb, 'deudas_empleados'));
      const montoTotal = Number(deudaForm.monto_total);

      await set(newDeudaRef, {
        id_empleado: deudaForm.id_empleado,
        tipo: deudaForm.tipo,
        monto_total: montoTotal,
        saldo_pendiente: montoTotal,
        cuota_por_pago: Number(deudaForm.cuota_por_pago),
        motivo: deudaForm.motivo || `${deudaForm.tipo} registrado por RRHH`,
        sucursal: deudaForm.sucursal || emp?.id_sucursal || sucursalActiva || 'SUC-01',
        fecha_creacion: new Date().toISOString(),
        estado: 'Activo'
      });

      const etiqueta = await ejecutarDesembolsoEmpleado({
        deudaId: newDeudaRef.key,
        empleadoNombre: empName,
        tipo: deudaForm.tipo,
        monto: montoTotal,
        motivo: deudaForm.motivo || `${deudaForm.tipo} registrado por RRHH`,
        sucursalId: deudaForm.sucursal || emp?.id_sucursal || sucursalActiva || 'SUC-01',
        origenDesembolso: deudaForm.origen_desembolso || 'sin_desembolso',
        idTurno: deudaForm.id_turno,
        idCuentaBancaria: deudaForm.id_cuenta_bancaria,
        comprobante: deudaForm.comprobante
      });

      toast.success(`${deudaForm.tipo} registrado (${etiqueta})`);
      setIsDeudaModalOpen(false);
      setDeudaForm({
        id_empleado: '',
        tipo: 'Adelanto',
        monto_total: '',
        cuota_por_pago: '',
        motivo: '',
        sucursal: sucursalActiva || 'SUC-01',
        origen_desembolso: 'caja_pos',
        id_turno: '',
        id_cuenta_bancaria: '',
        comprobante: ''
      });
    } catch (error) {
      toast.error("Error: " + error.message);
    }
  };

  // Filtrado de empleados en expedientes
  const filteredEmpleados = usuarios.filter(u => {
    const text = `${u.nombre_completo || ''} ${u.funcion || ''} ${u.cedula || ''}`.toLowerCase();
    return text.includes(searchEmpleado.toLowerCase());
  });

  // Empleado activo para el modal de expediente con cálculos reactivos en vivo
  const activeExpedienteEmp = selectedExpediente ? (usuarios.find(u => u.id === selectedExpediente.id) || selectedExpediente) : null;
  const empCalculoModal = activeExpedienteEmp ? {
    ...activeExpedienteEmp,
    fecha_ingreso: formExpediente.fecha_ingreso || activeExpedienteEmp.fecha_ingreso || '',
    salario_base: formExpediente.salario_base !== undefined ? formExpediente.salario_base : activeExpedienteEmp.salario_base
  } : null;
  const vacInfoModal = empCalculoModal ? calcVacaciones(empCalculoModal) : null;
  const antigModal = empCalculoModal ? calcAntiguedad(empCalculoModal.fecha_ingreso) : null;
  const prestModal = empCalculoModal ? calcPrestacionesNicaragua(empCalculoModal) : null;

  const isPayrollSection = ['generar', 'historial'].includes(activeTab);

  // Redirigir pestaña duplicada de deudas a la pantalla oficial unificada
  if (activeTab === 'deudas') {
    return <Navigate to="/reportes?tab=empleados" replace />;
  }

  return (
    <div className="space-y-2.5 animate-in fade-in duration-300 w-full pb-10">
      
      {/* PESTAÑAS COMPACTAS DEL BLOQUE ACTIVO (Personal vs Planilla están separados en el menú lateral) */}
      <div className="flex items-center justify-between gap-2 border-b border-gray-200 overflow-x-auto scrollbar-hide">
        <div className="flex gap-1.5 min-w-0">
          {(isPayrollSection
            ? [
                { id: 'generar', label: 'Generar Planilla', icon: <CalendarDays size={14} /> },
                { id: 'historial', label: 'Historial de Planillas', icon: <History size={14} /> }
              ]
            : [
                { id: 'expedientes', label: 'Expedientes', icon: <Briefcase size={14} /> },
                { id: 'asistencia', label: 'Asistencia', icon: <Clock size={14} /> },
                { id: 'accesos_sucursales', label: 'Accesos por Sede', icon: <Store size={14} /> },
                { id: 'solicitudes', label: `Solicitudes (${solicitudesPendientes.length})`, icon: <Palmtree size={14} /> }
              ]
          ).map(tab => (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`px-3 py-1.5 font-bold text-xs border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id 
                  ? 'border-blue-600 text-blue-600 bg-blue-50/50 rounded-t-lg' 
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
              }`}
            >
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        {!isPayrollSection && solicitudesPendientes.length > 0 && (
          <button
            onClick={() => handleTabChange('solicitudes')}
            className="bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold px-2.5 py-1 rounded-lg text-[11px] flex items-center gap-1 transition-colors animate-pulse cursor-pointer whitespace-nowrap shrink-0 mb-1"
          >
            <Clock size={13} className="text-amber-700" />
            {solicitudesPendientes.length} Pendiente(s)
          </button>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 1. PESTAÑA: EXPEDIENTES DE PERSONAL (TABLA COMPACTA)                      */}
      {/* ========================================================================= */}
      {activeTab === 'expedientes' && (
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-2 bg-white p-2.5 rounded-xl border border-gray-200 shadow-xs">
            <div className="relative w-full sm:w-72">
              <input
                type="text"
                placeholder="Buscar por nombre, cargo o cédula..."
                value={searchEmpleado}
                onChange={e => setSearchEmpleado(e.target.value)}
                className="w-full border border-gray-200 py-1.5 pl-8 pr-3 rounded-lg text-xs outline-none focus:ring-2 focus:ring-blue-500"
              />
              <Search className="absolute left-2.5 top-2 text-gray-400" size={14} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-gray-500 justify-end">
              <button
                onClick={handleOpenNuevoColaborador}
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <UserPlus size={14} /> Nuevo Colaborador
              </button>
              <span className="bg-gray-100 px-2.5 py-1 rounded-lg">
                Total: <strong>{usuarios.length}</strong>
              </span>
              <span className="bg-green-50 text-green-700 px-2.5 py-1 rounded-lg border border-green-200">
                Activos: <strong>{usuarios.filter(u => u.estado === 'Activo').length}</strong>
              </span>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-2 whitespace-nowrap">Colaborador</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Cargo</th>
                    <th className="px-2.5 py-2 whitespace-nowrap hidden md:table-cell">Cédula</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Sucursal</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Esquema</th>
                    <th className="px-2.5 py-2 whitespace-nowrap hidden lg:table-cell">Caja</th>
                    <th className="px-2.5 py-2 whitespace-nowrap hidden sm:table-cell">Rol</th>
                    <th className="px-2.5 py-2 text-center whitespace-nowrap">Estado</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {filteredEmpleados.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-gray-400">
                        No se encontraron colaboradores que coincidan con la búsqueda.
                      </td>
                    </tr>
                  ) : (
                    filteredEmpleados.map(emp => {
                      const cajaAsignadaObj = cajas.find(c => c.id === emp.id_caja_asignada);
                      const cajaLabel = cajaAsignadaObj ? cajaAsignadaObj.codigo : (emp.nombre_caja_asignada || 'Asignada');
                      const cajaTitle = cajaAsignadaObj ? `${cajaAsignadaObj.codigo} (${cajaAsignadaObj.nombre})` : (emp.nombre_caja_asignada || 'Asignada');
                      const esquemaTexto = emp.tipo_salario === 'Mixto'
                        ? `Mixto (C$ ${emp.salario_base || 0} + ${emp.porcentaje_comision || 50}%)`
                        : emp.tipo_salario === 'Fijo'
                          ? `Fijo (C$ ${emp.salario_base || 0})`
                          : `Comisión (${emp.porcentaje_comision || 50}%)`;

                      return (
                        <tr
                          key={emp.id}
                          onClick={() => handleOpenExpediente(emp)}
                          className="hover:bg-blue-50/50 transition-colors cursor-pointer"
                        >
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 font-black text-xs flex items-center justify-center shrink-0">
                                {emp.nombre_completo?.charAt(0) || 'E'}
                              </div>
                              <span className="font-bold text-gray-900 truncate max-w-[190px]" title={emp.nombre_completo}>
                                {emp.nombre_completo}
                              </span>
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap font-semibold text-blue-700">
                            {emp.funcion || 'Colaborador'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-[11px] text-gray-500 hidden md:table-cell">
                            {emp.cedula || 'Pendiente'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            <span className="font-mono text-[10px] font-bold bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">
                              {emp.id_sucursal || 'SUC-01'}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-gray-700 font-medium">
                            {esquemaTexto}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap hidden lg:table-cell">
                            {emp.id_caja_asignada ? (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded-md"
                                title={cajaTitle}
                              >
                                <Store size={11} className="shrink-0" /> {cajaLabel}
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap hidden sm:table-cell">
                            <span className="text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 px-1.5 py-0.5 rounded-full">
                              {emp.rol || 'Usuario'}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              emp.estado === 'Activo' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                            }`}>
                              {emp.estado || 'Activo'}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => handleOpenExpediente(emp)}
                              className="bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold px-2.5 py-1 rounded-lg text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                              title="Abrir Ficha y Expediente completo"
                            >
                              <Eye size={13} /> Ficha
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. PESTAÑA: CONTROL DE ASISTENCIA                                         */}
      {/* ========================================================================= */}
      {activeTab === 'asistencia' && (
        <div className="space-y-4">
          <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Fecha de Registro</label>
                <input
                  type="date"
                  value={fechaAsistencia}
                  onChange={e => setFechaAsistencia(e.target.value)}
                  className="border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Sucursal</label>
                <select
                  value={sucursal}
                  onChange={e => setSucursal(e.target.value)}
                  className="border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold bg-white"
                >
                  <option value="SUC-01">Sucursal Principal (SUC-01)</option>
                  <option value="SUC-02">Sucursal Norte (SUC-02)</option>
                </select>
              </div>
            </div>

            <button
              onClick={handleMarcarTodosPresentes}
              className="bg-green-600 hover:bg-green-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs flex items-center gap-2 shadow-sm transition-all"
            >
              <CheckCheck size={16} /> Marcar Todos Presentes (Hoy)
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100">
                  <tr>
                    <th className="p-4">Colaborador</th>
                    <th className="p-4">Cargo / Función</th>
                    <th className="p-4 text-center">Estado de Asistencia</th>
                    <th className="p-4 text-center">Hora Entrada</th>
                    <th className="p-4 text-center">Hora Salida</th>
                    <th className="p-4">Observaciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {usuarios.filter(u => u.estado === 'Activo' && (u.id_sucursal === sucursal || !u.id_sucursal)).map(emp => {
                    const record = asistencias[emp.id] || {};
                    const estado = record.estado || 'Sin registrar';

                    return (
                      <tr key={emp.id} className="hover:bg-gray-50">
                        <td className="p-4">
                          <span className="font-bold text-gray-800">{emp.nombre_completo}</span>
                        </td>
                        <td className="p-4 text-xs font-semibold text-gray-500">
                          {emp.funcion || 'Colaborador'}
                        </td>
                        <td className="p-4 text-center">
                          <div className="inline-flex gap-1 bg-gray-100 p-1 rounded-xl">
                            {['Presente', 'Tardanza', 'Falta', 'Vacaciones'].map(st => (
                              <button
                                key={st}
                                onClick={() => handleUpdateAsistencia(emp.id, emp.nombre_completo, st)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                                  estado === st 
                                    ? (st === 'Presente' ? 'bg-green-600 text-white shadow-xs' :
                                       st === 'Tardanza' ? 'bg-amber-500 text-white shadow-xs' :
                                       st === 'Falta' ? 'bg-red-600 text-white shadow-xs' : 'bg-blue-600 text-white shadow-xs')
                                    : 'text-gray-500 hover:bg-gray-200'
                                }`}
                              >
                                {st}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td className="p-4 text-center font-mono text-xs text-gray-600">
                          {record.hora_entrada || '--:--'}
                        </td>
                        <td className="p-4 text-center font-mono text-xs text-gray-600">
                          {record.hora_salida || '--:--'}
                        </td>
                        <td className="p-4 text-xs text-gray-400">
                          {record.notas || 'Sin notas'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2.B PESTAÑA: BITÁCORA Y CONTROL DE ACCESOS POR SUCURSAL                    */}
      {/* ========================================================================= */}
      {activeTab === 'accesos_sucursales' && (
        <BitacoraAccesosSucursales />
      )}

      {/* ========================================================================= */}
      {/* 3. PESTAÑA: BANDEJA DE SOLICITUDES DE PERSONAL                            */}
      {/* ========================================================================= */}
      {activeTab === 'solicitudes' && (
        <div className="space-y-4">
          <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
            <h2 className="font-bold text-gray-800 text-base mb-1">Bandeja de Aprobación de Solicitudes</h2>
            <p className="text-xs text-gray-500">
              Revisa y aprueba solicitudes de vacaciones, adelantos, créditos de repuestos y préstamos solicitadas por los empleados desde su portal.
            </p>
          </div>

          {solicitudes.length === 0 ? (
            <div className="bg-white p-12 text-center rounded-2xl border border-gray-100 text-gray-400">
              <Palmtree className="mx-auto mb-2 opacity-50" size={36} />
              <p className="font-bold text-sm">No hay solicitudes registradas</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {solicitudes.map(sol => (
                <div 
                  key={sol.id} 
                  className={`bg-white p-5 rounded-2xl border shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4 transition-all ${
                    sol.estado === 'Pendiente' ? 'border-amber-300 bg-amber-50/20' : 'border-gray-100'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <div className={`p-3 rounded-2xl ${
                      sol.tipo === 'Vacaciones' ? 'bg-amber-100 text-amber-800' :
                      sol.tipo === 'Adelanto' ? 'bg-orange-100 text-orange-800' :
                      sol.tipo === 'Préstamo' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'
                    }`}>
                      {sol.tipo === 'Vacaciones' ? <Palmtree size={22} /> :
                       sol.tipo === 'Adelanto' ? <DollarSign size={22} /> :
                       sol.tipo === 'Préstamo' ? <HandCoins size={22} /> : <Package size={22} />}
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-gray-800 text-base">{sol.nombre_empleado}</span>
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          {sol.tipo}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          {sol.fecha_solicitud ? formatDateTimeNI(sol.fecha_solicitud) : 'Reciente'}
                        </span>
                      </div>

                      <div className="text-sm text-gray-700 mt-1 font-medium">
                        {sol.tipo === 'Vacaciones' && (
                          <span>Período solicitado: <strong>{sol.fecha_inicio}</strong> al <strong>{sol.fecha_fin}</strong> (<strong>{sol.dias_solicitados} días</strong>)</span>
                        )}
                        {sol.tipo === 'Adelanto' && (
                          <span>Monto: <strong className="text-orange-700">C$ {Number(sol.monto || 0).toFixed(2)}</strong> (Deducción íntegra en el próximo corte)</span>
                        )}
                        {sol.tipo === 'Préstamo' && (
                          <span>Monto: <strong className="text-purple-700">C$ {Number(sol.monto || 0).toFixed(2)}</strong> en <strong>{sol.cuotas_sugeridas || 1} cuotas</strong></span>
                        )}
                        {sol.tipo === 'Crédito' && (
                          <span>Producto: <strong>{sol.producto_detalle}</strong> • Valor: <strong className="text-blue-700">C$ {Number(sol.monto || 0).toFixed(2)}</strong></span>
                        )}
                      </div>

                      <p className="text-xs text-gray-500 italic mt-0.5">
                        Motivo: "{sol.motivo}"
                      </p>

                      {sol.observaciones_resolucion && (
                        <p className="text-xs text-red-600 mt-1 font-medium">
                          Motivo rechazo: {sol.observaciones_resolucion}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Acciones */}
                  <div className="flex items-center gap-2 self-end md:self-center">
                    {sol.estado === 'Pendiente' ? (
                      <>
                        <button
                          onClick={() => handleAprobarSolicitud(sol)}
                          className="bg-green-600 hover:bg-green-700 text-white font-bold px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-all"
                        >
                          <Check size={14} /> Aprobar
                        </button>
                        <button
                          onClick={() => { setSolicitudARechazar(sol); setMotivoRechazo(''); }}
                          className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-all"
                        >
                          <X size={14} /> Rechazar
                        </button>
                      </>
                    ) : (
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                        sol.estado === 'Aprobada' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                      }`}>
                        {sol.estado} por {sol.resuelta_por || 'Gerencia'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. PESTAÑA: GENERAR PLANILLA / CORTES FLEXIBLES                           */}
      {/* ========================================================================= */}
      {activeTab === 'generar' && (
        <div className="space-y-6">
          {/* PANEL DE CONFIGURACIÓN DE PLANILLA Y PERIODICIDAD */}
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-gray-100 pb-3">
              <div>
                <h3 className="font-black text-gray-800 text-sm flex items-center gap-2">
                  <CalendarDays className="text-blue-600" size={18} />
                  Parámetros de Corte de Nómina
                </h3>
                <p className="text-xs text-gray-500">
                  Calcula planillas semanales, quincenales o mensuales con deducciones independientes de INSS e IR.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Fecha Inicio</label>
                <input 
                  type="date" 
                  value={fechaInicio} 
                  onChange={e => setFechaInicio(e.target.value)} 
                  className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white" 
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Fecha Fin</label>
                <input 
                  type="date" 
                  value={fechaFin} 
                  onChange={e => setFechaFin(e.target.value)} 
                  className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white" 
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">
                  Frecuencia del Corte
                </label>
                <select
                  value={periodicidadPlanilla}
                  onChange={e => setPeriodicidadPlanilla(e.target.value)}
                  className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm bg-white text-blue-900"
                >
                  <option value="Semanal">Semanal (7 días • Salario / 4.33)</option>
                  <option value="Quincenal">Quincenal (15 días • Salario / 2)</option>
                  <option value="Mensual">Mensual (30 días • Salario Completo)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">
                  Filtrar Colaboradores
                </label>
                <select
                  value={filtroPeriodicidad}
                  onChange={e => setFiltroPeriodicidad(e.target.value)}
                  className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-xs bg-white text-gray-800"
                >
                  <option value="todos">Todos los Colaboradores Activos</option>
                  <option value="coincidentes">Solo con Frecuencia {periodicidadPlanilla}</option>
                </select>
              </div>

              <button 
                onClick={calcularNomina} 
                className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-md shadow-blue-200 transition-all cursor-pointer text-sm"
              >
                <CalendarDays size={18} /> Calcular Planilla
              </button>
            </div>

            {/* Toggles globales de INSS e IR para este corte */}
            <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-gray-100 text-xs">
              <span className="font-bold text-gray-500 uppercase text-[11px]">Deducciones de Ley en este corte:</span>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deducirInssGlobal}
                  onChange={e => setDeducirInssGlobal(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-600 accent-blue-600"
                />
                <span className="font-semibold text-gray-700">
                  Deducir INSS Laboral (7%) a empleados con cotización activa
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deducirIrGlobal}
                  onChange={e => setDeducirIrGlobal(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-600 accent-blue-600"
                />
                <span className="font-semibold text-gray-700">
                  Deducir Retención Salarial IR a empleados sujetos a retención
                </span>
              </label>
            </div>
          </div>

          {nominaBorrador && (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden space-y-0">
              {editingNomina && (
                <div className="p-3 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-bold">
                    <RotateCcw size={15} className="text-amber-600" />
                    <span>
                      {(!editingNomina.estado || editingNomina.estado === 'Aprobada')
                        ? `Rectificando Planilla Aprobada (${formatDateNI(editingNomina.fecha_inicio)} al ${formatDateNI(editingNomina.fecha_fin)}). Al guardar se ajustarán automáticamente deudas y Contabilidad.`
                        : `Editando Borrador de Planilla (${formatDateNI(editingNomina.fecha_inicio)} al ${formatDateNI(editingNomina.fecha_fin)}).`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelEditNomina}
                    className="px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 font-bold hover:bg-amber-100 cursor-pointer"
                  >
                    Cancelar edición
                  </button>
                </div>
              )}

              <div className="p-4 bg-gray-50 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                <div>
                  <h3 className="font-bold text-gray-800 flex items-center gap-2 text-sm">
                    <DollarSign className="text-green-600" size={18} /> 
                    {editingNomina ? 'Revisión / Rectificación de Planilla' : 'Borrador de Planilla'} ({periodicidadPlanilla})
                  </h3>
                  <p className="text-xs text-gray-500">
                    Suma <strong>Bonos (+)</strong>, resta <strong>Otros Descuentos (-)</strong> o ajusta <strong>Sueldo, Comisiones, INSS, IR y Deudas</strong> antes o después de aprobar.
                  </p>
                </div>
                <span className="text-xs font-bold bg-blue-100 text-blue-800 px-3 py-1 rounded-full">
                  Corte {periodicidadPlanilla}: {formatDateNI(fechaInicio)} al {formatDateNI(fechaFin)}
                </span>
              </div>

              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-white text-gray-500 font-bold border-b border-gray-100 text-[11px]">
                    <tr>
                      <th className="px-2.5 py-3">Colaborador</th>
                      <th className="px-2.5 py-3">Sueldo Base</th>
                      <th className="px-2.5 py-3 text-green-600">Comisiones (+)</th>
                      <th className="px-2.5 py-3 text-emerald-700">Bonos / Extras (+)</th>
                      <th className="px-2.5 py-3 text-purple-700">INSS 7% (-)</th>
                      <th className="px-2.5 py-3 text-amber-700">IR (-)</th>
                      <th className="px-2.5 py-3 text-red-500">Deudas (-)</th>
                      <th className="px-2.5 py-3 text-rose-700">Otros Desc. (-)</th>
                      <th className="px-2.5 py-3">Nota / Motivo</th>
                      <th className="px-2.5 py-3 text-blue-700 font-black text-right sticky right-0 bg-white z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)]">Neto a Pagar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50 text-xs">
                    {nominaBorrador.map(line => (
                      <tr key={line.id_empleado} className="group hover:bg-gray-50">
                        <td className="px-2.5 py-2.5 font-bold text-gray-800">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRemoveLineFromBorrador(line.id_empleado)}
                              className="text-gray-300 hover:text-rose-500 p-0.5 rounded cursor-pointer"
                              title="Excluir colaborador de esta planilla"
                            >
                              <X size={13} />
                            </button>
                            <div>
                              <div>{line.nombre}</div>
                              <span className="text-[10px] text-gray-400 font-normal">
                                {line.tipo_salario} • {line.periodicidad}
                                {line.salario_base_mensual > 0 ? ` • Base/mes: C$ ${Number(line.salario_base_mensual).toFixed(2)}` : ''}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <input 
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            className="w-24 border border-gray-200 p-1.5 rounded-lg outline-none focus:border-blue-500 font-mono font-bold text-xs"
                            value={line.sueldo_base}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'sueldo_base', e.target.value)}
                          />
                        </td>

                        <td className="px-2.5 py-2.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            className="w-24 border border-green-200 bg-green-50/40 p-1.5 rounded-lg outline-none focus:border-green-500 font-mono font-bold text-xs text-green-800"
                            value={line.comisiones}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'comisiones', e.target.value)}
                          />
                        </td>

                        <td className="px-2.5 py-2.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            className="w-24 border border-emerald-300 bg-emerald-50/50 p-1.5 rounded-lg outline-none focus:border-emerald-500 font-mono font-bold text-xs text-emerald-900"
                            value={line.bonos_extra ?? 0}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'bonos_extra', e.target.value)}
                            title="Sumar bono, horas extra o ajuste positivo"
                          />
                        </td>

                        {/* INSS Laboral (7%) */}
                        <td className="px-2.5 py-2.5">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              className="w-20 border border-purple-200 bg-purple-50/40 p-1.5 rounded-lg outline-none focus:border-purple-500 font-mono font-bold text-xs text-purple-900"
                              value={line.inss_laboral}
                              onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'inss_laboral', e.target.value)}
                              disabled={!line.aplica_inss}
                            />
                            <button
                              type="button"
                              onClick={() => handleToggleBorradorInss(line.id_empleado)}
                              className={`p-1 rounded text-[10px] font-bold cursor-pointer ${
                                line.aplica_inss ? 'bg-purple-100 text-purple-800' : 'bg-gray-100 text-gray-400'
                              }`}
                              title={line.aplica_inss ? 'INSS Activo (Clic para desactivar)' : 'INSS Desactivado (Clic para activar)'}
                            >
                              {line.aplica_inss ? '✓' : '✗'}
                            </button>
                          </div>
                          {line.aplica_inss && (
                            <button
                              type="button"
                              onClick={() => handleCycleBorradorBaseInss(line.id_empleado)}
                              className="text-[9px] text-purple-700 hover:text-purple-900 underline block mt-0.5 font-medium cursor-pointer"
                              title="Clic para cambiar base de cálculo (Salario Base ↔ Comisiones ↔ Ambos)"
                            >
                              {line.base_calculo_inss === 'salario_base' ? (line.sueldo_base > 0 ? 'S. Base' : 'Comis.') : line.base_calculo_inss === 'comisiones' ? 'Comis.' : 'Total'} ↻
                            </button>
                          )}
                        </td>

                        {/* IR Retención Salarial */}
                        <td className="px-2.5 py-2.5">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              className="w-20 border border-amber-200 bg-amber-50/40 p-1.5 rounded-lg outline-none focus:border-amber-500 font-mono font-bold text-xs text-amber-900"
                              value={line.ir}
                              onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'ir', e.target.value)}
                              disabled={!line.aplica_ir}
                            />
                            <button
                              type="button"
                              onClick={() => handleToggleBorradorIr(line.id_empleado)}
                              className={`p-1 rounded text-[10px] font-bold cursor-pointer ${
                                line.aplica_ir ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-400'
                              }`}
                              title={line.aplica_ir ? 'IR Activo (Clic para desactivar)' : 'IR Desactivado (Clic para activar)'}
                            >
                              {line.aplica_ir ? '✓' : '✗'}
                            </button>
                          </div>
                        </td>

                        {/* Deudas y préstamos (editable!) */}
                        <td className="px-2.5 py-2.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            className="w-22 border border-red-200 bg-red-50/40 p-1.5 rounded-lg outline-none focus:border-red-500 font-mono font-bold text-xs text-red-700"
                            value={line.deducciones_deudas ?? 0}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'deducciones_deudas', e.target.value)}
                            title="Ajustar cuota de deudas a descontar en este corte (0 para no descontar ahora)"
                          />
                          {line.detalles_deducciones && line.detalles_deducciones.length > 0 && (
                            <div className="text-[9px] text-gray-400 mt-0.5 max-w-[140px] truncate" title={line.detalles_deducciones.map(d => `${d.tipo}: C$ ${Number(d.monto_deducido || 0).toFixed(2)}`).join(', ')}>
                              {line.detalles_deducciones.map(d => `${d.tipo} (C$${Number(d.monto_deducido || 0).toFixed(0)})`).join(', ')}
                            </div>
                          )}
                        </td>

                        {/* Otros descuentos manuales */}
                        <td className="px-2.5 py-2.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            className="w-22 border border-rose-300 bg-rose-50/50 p-1.5 rounded-lg outline-none focus:border-rose-500 font-mono font-bold text-xs text-rose-800"
                            value={line.otros_descuentos ?? 0}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'otros_descuentos', e.target.value)}
                            title="Restar faltas, tardanzas u otros descuentos manuales"
                          />
                        </td>

                        {/* Nota / motivo del ajuste */}
                        <td className="px-2.5 py-2.5">
                          <input
                            type="text"
                            placeholder="Opcional..."
                            className="w-32 border border-gray-200 p-1.5 rounded-lg outline-none focus:border-blue-500 text-xs"
                            value={line.nota_ajuste || ''}
                            onChange={(e) => handleBorradorFieldChange(line.id_empleado, 'nota_ajuste', e.target.value)}
                          />
                        </td>

                        <td className="px-2.5 py-2.5 font-black text-blue-800 text-sm font-mono text-right sticky right-0 bg-white group-hover:bg-gray-50 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)]">
                          C$ {Number(line.neto || 0).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-blue-50/70 font-black text-blue-950 border-t-2 border-blue-200 text-xs">
                    <tr>
                      <td className="px-2.5 py-3 text-right uppercase">Totales:</td>
                      <td className="px-2.5 py-3 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.sueldo_base || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-green-700 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.comisiones || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-emerald-800 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.bonos_extra || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-purple-800 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.inss_laboral || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-amber-800 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.ir || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-red-700 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.deducciones_deudas || 0), 0).toFixed(2)}</td>
                      <td className="px-2.5 py-3 text-rose-800 font-mono">C$ {nominaBorrador.reduce((s, l) => s + Number(l.otros_descuentos || 0), 0).toFixed(2)}</td>
                      <td></td>
                      <td className="px-2.5 py-3 text-base text-blue-900 font-black font-mono text-right sticky right-0 bg-blue-50 z-10">
                        C$ {nominaBorrador.reduce((sum, l) => sum + Number(l.neto || 0), 0).toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="p-4 bg-gray-50 flex flex-wrap justify-end gap-2.5 border-t border-gray-100">
                {editingNomina && (!editingNomina.estado || editingNomina.estado === 'Aprobada') ? (
                  <button
                    type="button"
                    disabled={savingNomina}
                    onClick={() => guardarNomina('rectificar_aprobada')}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-md shadow-indigo-200 transition-all cursor-pointer text-xs sm:text-sm"
                  >
                    <RotateCcw size={17} /> {savingNomina ? 'Guardando...' : 'Guardar Rectificación y Sincronizar'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={savingNomina}
                      onClick={() => guardarNomina('borrador')}
                      className="bg-amber-100 hover:bg-amber-200 disabled:opacity-50 text-amber-900 border border-amber-300 px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 transition-all cursor-pointer text-xs sm:text-sm"
                    >
                      <Save size={16} /> Guardar Borrador (En Revisión)
                    </button>
                    <button
                      type="button"
                      disabled={savingNomina}
                      onClick={() => guardarNomina('aprobar')}
                      className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-md shadow-green-200 transition-all cursor-pointer text-xs sm:text-sm"
                    >
                      <CheckCircle2 size={18} /> {savingNomina ? 'Aprobando...' : `Aprobar y Pagar Nómina (${periodicidadPlanilla})`}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. PESTAÑA: HISTORIAL DE NÓMINAS                                          */}
      {/* ========================================================================= */}
      {activeTab === 'historial' && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-gray-700">Historial de Planillas ({nominas.length})</span>
            {nominas.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    'historial_planillas',
                    ['Fecha Generacion', 'Inicio', 'Fin', 'Periodicidad', 'Estado', 'Colaboradores', 'INSS', 'IR', 'Bonos', 'Otros Desc', 'Total Pagado'],
                    nominas.map((n) => [
                      n.fecha_generacion ? formatDateNI(n.fecha_generacion) : '',
                      n.fecha_inicio ? formatDateNI(n.fecha_inicio) : '',
                      n.fecha_fin ? formatDateNI(n.fecha_fin) : '',
                      n.periodicidad || 'Quincenal',
                      n.estado || 'Aprobada',
                      Array.isArray(n.detalles) ? n.detalles.length : 0,
                      Number(n.total_inss || 0).toFixed(2),
                      Number(n.total_ir || 0).toFixed(2),
                      Number(n.total_bonos || 0).toFixed(2),
                      Number(n.total_otros_descuentos || 0).toFixed(2),
                      Number(n.total_pagado || 0).toFixed(2)
                    ])
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
                title="Exportar historial de planillas a Excel / CSV"
              >
                <Download size={12} /> CSV
              </button>
            )}
          </div>
          {nominas.length === 0 ? (
            <div className="p-10 text-center text-gray-500">No hay nóminas registradas.</div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs sm:text-sm whitespace-nowrap">
                <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-[11px] uppercase">
                  <tr>
                    <th className="px-3.5 py-3">Fecha Generación</th>
                    <th className="px-3.5 py-3">Período y Frecuencia</th>
                    <th className="px-3.5 py-3 text-center">Estado</th>
                    <th className="px-3.5 py-3 text-purple-700 text-right">INSS (7%)</th>
                    <th className="px-3.5 py-3 text-amber-700 text-right">IR</th>
                    <th className="px-3.5 py-3 text-blue-900 font-black text-right">Total Pagado</th>
                    <th className="px-3.5 py-3">Detalle</th>
                    <th className="px-3.5 py-3 text-center sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {nominas.map(nom => {
                    const isDraft = nom.estado === 'Borrador';
                    return (
                      <tr key={nom.id} className="group hover:bg-blue-50/30 transition-colors">
                        <td className="px-3.5 py-3 font-bold text-gray-800">
                          {nom.fecha_generacion ? formatDateNI(nom.fecha_generacion) : '-'}
                        </td>
                        <td className="px-3.5 py-3 text-gray-700">
                          <span className="font-semibold">{formatDateNI(nom.fecha_inicio)} al {formatDateNI(nom.fecha_fin)}</span>
                          <span className="block text-[10px] text-gray-400 font-bold uppercase">{nom.periodicidad || 'Quincenal'}</span>
                        </td>
                        <td className="px-3.5 py-3 text-center">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                            isDraft
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}>
                            {isDraft ? 'Borrador / Revisión' : 'Aprobada y Pagada'}
                          </span>
                          {nom.rectificada && (
                            <span className="block text-[9px] text-indigo-600 font-bold mt-0.5">Rectificada</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 font-mono font-bold text-purple-800 text-right">
                          C$ {Number(nom.total_inss ?? nom.detalles?.reduce((s, l) => s + Number(l.inss_laboral || 0), 0) ?? 0).toFixed(2)}
                        </td>
                        <td className="px-3.5 py-3 font-mono font-bold text-amber-800 text-right">
                          C$ {Number(nom.total_ir ?? nom.detalles?.reduce((s, l) => s + Number(l.ir || 0), 0) ?? 0).toFixed(2)}
                        </td>
                        <td className="px-3.5 py-3 font-black text-green-700 font-mono text-sm text-right">
                          C$ {Number(nom.total_pagado || 0).toFixed(2)}
                        </td>
                        <td className="px-3.5 py-3 text-xs text-gray-500">
                          {nom.detalles?.length || 0} colaboradores
                        </td>
                        <td className="px-3.5 py-3 text-center sticky right-0 bg-white group-hover:bg-blue-50/30 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)]">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewingNomina(nom)}
                              className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-100 transition-colors cursor-pointer"
                              title="Ver detalle completo e imprimir planilla"
                            >
                              <Eye size={15} />
                            </button>
                            {isDraft && isAdminOrSuper && (
                              <button
                                type="button"
                                onClick={() => handleApproveDraftNomina(nom)}
                                className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-100 transition-colors cursor-pointer"
                                title="Aprobar y pagar borrador"
                              >
                                <CheckCircle2 size={15} />
                              </button>
                            )}
                            {(isAdminOrSuper || isDraft) && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditNomina(nom)}
                                className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-100 transition-colors cursor-pointer"
                                title={isDraft ? 'Editar borrador antes de aprobar' : 'Rectificar planilla (sumar/descontar)'}
                              >
                                <Edit3 size={15} />
                              </button>
                            )}
                            {isAdminOrSuper && (
                              <button
                                type="button"
                                onClick={() => handleDeleteNomina(nom)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-100 transition-colors cursor-pointer"
                                title="Eliminar planilla y revertir deudas/contabilidad"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. PESTAÑA: DEDUCCIONES Y DEUDAS                                          */}
      {/* ========================================================================= */}
      {activeTab === 'deudas' && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3 bg-white p-4 rounded-2xl border border-gray-100">
            <div>
              <h2 className="font-bold text-gray-800 text-sm">Control de Deudas y Deducciones</h2>
              <p className="text-xs text-gray-500">Adelantos de salario, préstamos en cuotas y créditos de repuestos.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/reportes"
                className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-4 py-2.5 rounded-xl font-bold flex items-center gap-1.5 text-xs transition-colors"
              >
                <FileText size={15} /> Ver Reporte Gerencial por Empleado
              </Link>
              <button onClick={() => {
                const defs = getDefaultDesembolsoState('Adelanto', sucursalActiva || 'SUC-01');
                setDeudaForm({
                  id_empleado: '',
                  tipo: 'Adelanto',
                  monto_total: '',
                  cuota_por_pago: '',
                  motivo: '',
                  ...defs
                });
                setIsDeudaModalOpen(true);
              }} className="bg-purple-600 hover:bg-purple-700 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-purple-200 text-xs cursor-pointer">
                <HandCoins size={16} /> Registrar Deuda Manual
              </button>
            </div>
          </div>
          
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            {deudas.length === 0 ? (
              <div className="p-10 text-center text-gray-500">No hay deudas registradas.</div>
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-100">
                    <tr>
                      <th className="p-4">Fecha</th>
                      <th className="p-4">Empleado</th>
                      <th className="p-4">Tipo</th>
                      <th className="p-4">Origen del Dinero / Sucursal</th>
                      <th className="p-4">Monto Original</th>
                      <th className="p-4">Cuota x Pago</th>
                      <th className="p-4">Saldo Pendiente</th>
                      <th className="p-4">Estado</th>
                      <th className="p-4 text-center">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deudas.map(ad => {
                      const empObj = usuarios.find(u => u.id === ad.id_empleado);
                      const empName = empObj?.nombre_completo || 'Desconocido';
                      const branchId = getDocBranch(ad) || empObj?.id_sucursal || 'SUC-01';
                      const branchTag = formatSucursalLabel(branchId, sucursalesList);
                      const hasDesembolso = Boolean(ad.desembolso_registrado);
                      const isSinSalida = ad.desembolso_origen === 'sin_desembolso' || ad.tipo === 'Crédito';

                      return (
                        <tr key={ad.id} className="hover:bg-gray-50">
                          <td className="p-4 text-gray-600">{ad.fecha_creacion ? formatDateNI(ad.fecha_creacion) : '-'}</td>
                          <td className="p-4 whitespace-normal min-w-[160px] max-w-[230px]">
                            <div className="font-bold text-gray-800">{empName}</div>
                            {ad.motivo && (
                              <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{ad.motivo}</div>
                            )}
                          </td>
                          <td className="p-4">
                            <span className={`px-2 py-1 rounded-full text-xs font-bold border ${ad.tipo === 'Adelanto' ? 'border-orange-200 text-orange-600 bg-orange-50' : ad.tipo === 'Préstamo' ? 'border-purple-200 text-purple-600 bg-purple-50' : 'border-blue-200 text-blue-600 bg-blue-50'}`}>
                              {ad.tipo}
                            </span>
                          </td>
                          <td className="p-4">
                            <div className="text-[11px] text-gray-500 font-semibold mb-1">{branchTag}</div>
                            {hasDesembolso ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full">
                                <CheckCircle2 size={11} /> {ad.desembolso_etiqueta || 'Salida registrada'}
                              </span>
                            ) : isSinSalida ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">
                                {ad.desembolso_etiqueta || 'Crédito de producto / sin salida'}
                              </span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                                  <AlertCircle size={11} /> Sin salida en caja/banco
                                </span>
                                {ad.estado === 'Activo' && (
                                  <button
                                    type="button"
                                    onClick={() => openVincularSalidaModal(ad)}
                                    className="text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                                  >
                                    Registrar Salida
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="p-4 text-gray-600">C$ {Number(ad.monto_total).toFixed(2)}</td>
                          <td className="p-4 text-gray-600">C$ {Number(ad.cuota_por_pago).toFixed(2)}</td>
                          <td className="p-4 font-black text-red-500">C$ {Number(ad.saldo_pendiente).toFixed(2)}</td>
                          <td className="p-4">
                            <span className={`px-2 py-1 rounded-full text-xs font-bold ${ad.estado === 'Activo' ? 'bg-yellow-100 text-yellow-700' : 'bg-green-100 text-green-700'}`}>
                              {ad.estado}
                            </span>
                          </td>
                          <td className="p-4 text-center">
                            <div className="inline-flex items-center gap-1">
                              {ad.estado !== 'Pagado' && Number(ad.saldo_pendiente || 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openAbonoDeudaModal(ad)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-xs cursor-pointer"
                                  title="Registrar abono o devolución total"
                                >
                                  <Banknote size={13} /> Abonar
                                </button>
                              )}
                              {user?.rol === 'SuperAdmin' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditDeudaModal(ad)}
                                    className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer"
                                    title="Editar / corregir registro (SuperAdmin)"
                                  >
                                    <Edit3 size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDeudaSuperAdmin(ad)}
                                    className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                    title="Eliminar registro erróneo (SuperAdmin)"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL FICHA / EXPEDIENTE INTEGRAL DEL COLABORADOR                         */}
      {/* ========================================================================= */}
      {isExpedienteModalOpen && selectedExpediente && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-4xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 max-h-[92vh] flex flex-col">
            
            {/* Header del expediente */}
            <div className="p-4 sm:p-6 bg-gradient-to-r from-blue-900 to-indigo-900 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-black text-lg sm:text-xl flex items-center gap-2">
                  <Briefcase className="text-blue-300" size={22} />
                  Expediente de {selectedExpediente.nombre_completo}
                </h3>
                <p className="text-xs text-blue-200 mt-0.5">
                  Ficha laboral integral • Código del Trabajo de Nicaragua
                </p>
              </div>
              <button
                onClick={() => setIsExpedienteModalOpen(false)}
                className="text-white/70 hover:text-white p-1 rounded-full hover:bg-white/10 text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>

            {/* Pestañas del expediente */}
            <div className="flex border-b border-gray-200 px-4 sm:px-6 bg-gray-50 gap-2 shrink-0 overflow-x-auto">
              <button
                onClick={() => setExpedienteTab('general')}
                className={`py-3 px-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  expedienteTab === 'general' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
                }`}
              >
                Datos Personales y Laborales
              </button>
              <button
                onClick={() => setExpedienteTab('prestaciones')}
                className={`py-3 px-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  expedienteTab === 'prestaciones' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
                }`}
              >
                Vacaciones y Prestaciones (Ley)
              </button>
              <button
                onClick={() => setExpedienteTab('acceso')}
                className={`py-3 px-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap flex items-center gap-1.5 ${
                  expedienteTab === 'acceso' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
                }`}
              >
                <ShieldCheck size={14} /> Acceso y Permisos (Sistema)
              </button>
            </div>

            {/* Contenido del expediente */}
            <form onSubmit={handleSaveExpediente} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {expedienteTab === 'general' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Nombre Completo</label>
                      <input
                        required
                        type="text"
                        value={formExpediente.nombre_completo}
                        onChange={e => setFormExpediente({ ...formExpediente, nombre_completo: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cédula de Identidad</label>
                      <input
                        type="text"
                        placeholder="001-000000-0000A"
                        value={formExpediente.cedula}
                        onChange={e => setFormExpediente({ ...formExpediente, cedula: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Teléfono</label>
                      <input
                        type="text"
                        placeholder="+505 8888-8888"
                        value={formExpediente.telefono}
                        onChange={e => setFormExpediente({ ...formExpediente, telefono: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Fecha de Ingreso</label>
                      <input
                        type="date"
                        value={formExpediente.fecha_ingreso}
                        onChange={e => setFormExpediente({ ...formExpediente, fecha_ingreso: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Función / Puesto</label>
                      <select
                        value={formExpediente.funcion}
                        onChange={e => setFormExpediente({ ...formExpediente, funcion: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-medium"
                      >
                        <option value="Mecánico">Mecánico</option>
                        <option value="Cajero">Cajero</option>
                        <option value="Vendedor">Vendedor</option>
                        <option value="Gerente">Gerente</option>
                        <option value="Auxiliar">Auxiliar</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Esquema Salarial</label>
                      <select
                        value={formExpediente.tipo_salario}
                        onChange={e => setFormExpediente({ ...formExpediente, tipo_salario: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-bold text-blue-900"
                      >
                        <option value="Comisión">Comisión (%)</option>
                        <option value="Fijo">Salario Fijo (C$)</option>
                        <option value="Mixto">Mixto (Fijo + Comisión)</option>
                      </select>
                    </div>

                    {formExpediente.tipo_salario === 'Fijo' && (
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Salario Fijo (C$)</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          value={formExpediente.salario_base}
                          onChange={e => setFormExpediente({ ...formExpediente, salario_base: sanitizeDecimalInput(e.target.value, 2) })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                          placeholder="0.00"
                        />
                      </div>
                    )}

                    {formExpediente.tipo_salario === 'Comisión' && (
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">% Comisión</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          value={formExpediente.porcentaje_comision}
                          onChange={e => setFormExpediente({ ...formExpediente, porcentaje_comision: sanitizeDecimalInput(e.target.value, 2) })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                          placeholder="50"
                        />
                      </div>
                    )}

                    {formExpediente.tipo_salario === 'Mixto' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-bold text-blue-700 mb-1 uppercase">Salario Base (C$)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={formExpediente.salario_base}
                            onChange={e => setFormExpediente({ ...formExpediente, salario_base: sanitizeDecimalInput(e.target.value, 2) })}
                            className="w-full border border-blue-300 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                            placeholder="0.00"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-blue-700 mb-1 uppercase">% Comisión</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={formExpediente.porcentaje_comision}
                            onChange={e => setFormExpediente({ ...formExpediente, porcentaje_comision: sanitizeDecimalInput(e.target.value, 2) })}
                            className="w-full border border-blue-300 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                            placeholder="50"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Sucursal Asignada</label>
                      <select
                        value={formExpediente.id_sucursal || 'SUC-01'}
                        onChange={e => setFormExpediente({ ...formExpediente, id_sucursal: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                      >
                        {sucursalesList.map(s => (
                          <option key={s.id} value={s.id}>{s.nombre} ({s.id})</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase flex items-center gap-1.5 text-blue-700">
                        <Store size={15} /> Caja Registradora Asignada
                      </label>
                      <select
                        value={formExpediente.id_caja_asignada || ''}
                        onChange={e => {
                          const val = e.target.value;
                          const foundC = cajas.find(c => c.id === val);
                          setFormExpediente({
                            ...formExpediente,
                            id_caja_asignada: val,
                            nombre_caja_asignada: foundC ? `${foundC.codigo} - ${foundC.nombre}` : ''
                          });
                        }}
                        className="w-full border border-blue-300 bg-blue-50/40 p-2 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">-- Sin Caja Asignada --</option>
                        {cajas.map(c => {
                          const enUso = c.usuario_asignado_id && c.usuario_asignado_id !== selectedExpediente?.id;
                          return (
                            <option key={c.id} value={c.id}>
                              {c.codigo} - {c.nombre} ({c.sucursal_id || 'SUC-01'}) {enUso ? `[En uso por: ${c.usuario_asignado_nombre}]` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        Si no tiene caja asignada, no podrá realizar apertura ni facturar en el POS.
                      </p>
                    </div>
                  </div>

                  {/* CONFIGURACIÓN DE PLANILLA (INSS / IR / PERIODICIDAD) */}
                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between border-b pb-1.5">
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <FileText size={15} className="text-blue-600" /> Parámetros de Planilla & Deducciones de Ley
                      </span>
                      <span className="text-[10px] text-gray-500 font-medium">Configuración individual</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Periodicidad de Pago</label>
                        <select
                          value={formExpediente.periodicidad_pago || 'Quincenal'}
                          onChange={e => setFormExpediente({ ...formExpediente, periodicidad_pago: e.target.value })}
                          className="w-full border p-2 rounded-xl text-xs bg-white font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="Quincenal">Quincenal (Cada 15 días)</option>
                          <option value="Semanal">Semanal (Cada 7 días)</option>
                          <option value="Mensual">Mensual (Mes Completo)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Base Deducción INSS (Mecánicos)</label>
                        <select
                          disabled={!formExpediente.aplica_inss}
                          value={formExpediente.base_calculo_inss || 'salario_base'}
                          onChange={e => setFormExpediente({ ...formExpediente, base_calculo_inss: e.target.value })}
                          className={`w-full border p-2 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500 font-bold ${
                            formExpediente.aplica_inss ? 'bg-white text-gray-800' : 'bg-gray-100 text-gray-400'
                          }`}
                        >
                          <option value="salario_base">Sobre Salario Base</option>
                          <option value="comisiones">Sobre Comisiones Ganadas</option>
                          <option value="ambos">Sobre Ambos (Base + Comisiones)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <label className="flex items-start gap-2.5 p-2 rounded-lg border bg-white cursor-pointer hover:border-blue-300 transition-colors">
                        <input
                          type="checkbox"
                          checked={Boolean(formExpediente.aplica_inss)}
                          onChange={e => setFormExpediente({ ...formExpediente, aplica_inss: e.target.checked })}
                          className="w-4 h-4 mt-0.5 text-blue-600 rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-bold text-gray-800 block">Deducción INSS Laboral (7%)</span>
                          <span className="text-[10px] text-gray-500 block">Activar si cotiza en el Seguro Social</span>
                        </div>
                      </label>

                      <label className="flex items-start gap-2.5 p-2 rounded-lg border bg-white cursor-pointer hover:border-blue-300 transition-colors">
                        <input
                          type="checkbox"
                          checked={Boolean(formExpediente.aplica_ir)}
                          onChange={e => setFormExpediente({ ...formExpediente, aplica_ir: e.target.checked })}
                          className="w-4 h-4 mt-0.5 text-blue-600 rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-bold text-gray-800 block">Retención IR Laboral</span>
                          <span className="text-[10px] text-gray-500 block">Art. 23 Ley 822 (Exento &lt; C$100k/año)</span>
                        </div>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Dirección Domiciliar</label>
                    <input
                      type="text"
                      value={formExpediente.direccion}
                      onChange={e => setFormExpediente({ ...formExpediente, direccion: e.target.value })}
                      placeholder="Dirección del colaborador..."
                      className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Contacto de Emergencia</label>
                    <input
                      type="text"
                      value={formExpediente.contacto_emergencia}
                      onChange={e => setFormExpediente({ ...formExpediente, contacto_emergencia: e.target.value })}
                      placeholder="Nombre y teléfono del contacto..."
                      className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Notas y Observaciones de RRHH</label>
                    <textarea
                      rows="2"
                      value={formExpediente.notas_expediente}
                      onChange={e => setFormExpediente({ ...formExpediente, notas_expediente: e.target.value })}
                      placeholder="Historial médico, certificaciones, observaciones..."
                      className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}

              {expedienteTab === 'prestaciones' && empCalculoModal && (
                <div className="space-y-4">
                  {/* ALERTA O RESUMEN DE FECHA DE INGRESO Y ANTIGÜEDAD */}
                  {!antigModal.tieneFecha ? (
                    <div className="bg-amber-50 border border-amber-300 p-4 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-950">
                      <div className="flex items-center gap-2.5">
                        <AlertCircle className="text-amber-600 shrink-0" size={22} />
                        <div>
                          <p className="text-xs font-bold">Fecha de Ingreso Laboral no establecida</p>
                          <p className="text-[11px] text-amber-800">
                            Para calcular la antigüedad legal y la acumulación de vacaciones (Art. 76) e indemnización (Art. 45), asigne la fecha en que inició a laborar:
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input
                          type="date"
                          value={formExpediente.fecha_ingreso || ''}
                          onChange={e => setFormExpediente({ ...formExpediente, fecha_ingreso: e.target.value })}
                          className="border border-amber-300 p-2 rounded-xl text-xs bg-white font-bold text-gray-800 outline-none focus:ring-2 focus:ring-amber-500 shadow-sm"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-blue-100 text-blue-700 rounded-xl">
                          <Briefcase size={16} />
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Fecha de Ingreso</span>
                          <strong className="text-gray-800 text-sm font-black">{empCalculoModal.fecha_ingreso}</strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
                          <Clock size={16} />
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Antigüedad Exacta</span>
                          <strong className="text-indigo-900 text-sm font-black">
                            {antigModal.anos > 0 ? `${antigModal.anos} a, ` : ''}
                            {antigModal.meses} m, {antigModal.dias} d
                          </strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-amber-100 text-amber-700 rounded-xl">
                          <Award size={16} />
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Tiempo Laborado</span>
                          <strong className="text-amber-900 text-sm font-black">
                            {antigModal.mesesTotales.toFixed(1)} meses acumulados
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* CÁLCULO LEGAL VACACIONES (ART. 76) */}
                  <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200 space-y-3">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-1">
                      <h4 className="font-bold text-amber-900 text-sm flex items-center gap-2">
                        <Palmtree size={18} className="text-amber-700" /> Vacaciones según Art. 76 Código del Trabajo
                      </h4>
                      <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full border border-amber-200 self-start sm:self-auto">
                        2.5 días por mes laborado (15 días / 6 meses)
                      </span>
                    </div>

                    <p className="text-xs text-amber-900/80 leading-relaxed">
                      Nicaragua estipula 15 días continuos de descanso remunerado por cada 6 meses continuos de servicio. Los días tomados deben estar respaldados con fechas exactas en la bitácora laboral para asegurar la credibilidad del reporte.
                    </p>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center pt-1">
                      <div className="bg-white p-3 rounded-xl border border-amber-200 shadow-sm">
                        <span className="text-[10px] uppercase font-bold text-gray-400 block">Acumulados por Ley</span>
                        <strong className="text-xl text-amber-900 block font-black my-0.5">
                          {vacInfoModal.diasAcumulados} días
                        </strong>
                        <span className="text-[10px] text-gray-500 font-medium">
                          {antigModal.tieneFecha ? `2.5 d × ${antigModal.mesesTotales.toFixed(1)} meses` : 'Pendiente de fecha'}
                        </span>
                      </div>

                      <div className="bg-white p-3 rounded-xl border border-amber-200 shadow-sm">
                        <span className="text-[10px] uppercase font-bold text-gray-400 block">Días Tomados (Auditados)</span>
                        <strong className="text-xl text-red-600 block font-black my-0.5">
                          {vacInfoModal.diasTomados} días
                        </strong>
                        <span className="text-[10px] text-gray-500 font-medium">
                          {vacInfoModal.periodos.length} período(s) en bitácora
                        </span>
                      </div>

                      <div className="bg-white p-3 rounded-xl border border-amber-200 shadow-sm">
                        <span className="text-[10px] uppercase font-bold text-gray-400 block">Saldo Disponible</span>
                        <strong className={`text-xl block font-black my-0.5 ${vacInfoModal.saldoReal < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                          {vacInfoModal.diasDisponibles} días
                        </strong>
                        <span className={`text-[10px] font-bold ${vacInfoModal.saldoReal < 0 ? 'text-red-500' : 'text-emerald-600'}`}>
                          {vacInfoModal.saldoReal < 0 ? `⚠️ Excedido por ${Math.abs(vacInfoModal.saldoReal)} d` : 'Disponibles para goce'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* BITÁCORA Y REGISTRO DE PERÍODOS DE VACACIONES */}
                  <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-sm space-y-3">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-gray-100 pb-3">
                      <div>
                        <h5 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                          <History size={16} className="text-amber-600" />
                          Bitácora de Períodos de Vacaciones Gozadas
                        </h5>
                        <p className="text-[11px] text-gray-500">
                          Historial exacto con fechas de inicio y fin registradas dentro del tiempo laborado.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleAbrirModalPeriodo(empCalculoModal)}
                        className="bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-sm shadow-amber-200 transition-all shrink-0"
                      >
                        <CalendarPlus size={14} /> Registrar Período de Vacaciones
                      </button>
                    </div>

                    {vacInfoModal.periodos.length === 0 ? (
                      <div className="text-center py-7 border-2 border-dashed border-gray-100 rounded-2xl bg-amber-50/20">
                        <Palmtree className="mx-auto text-amber-300 mb-2" size={32} />
                        <p className="text-xs font-bold text-gray-700">No hay períodos de vacaciones asentados</p>
                        <p className="text-[11px] text-gray-400 max-w-md mx-auto mt-0.5">
                          Para asentar vacaciones históricas o descansos tomados con anterioridad, haga clic en "+ Registrar Período de Vacaciones" indicando las fechas exactas dentro de su relación laboral.
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-xl border border-gray-100">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] sticky top-0 border-b border-gray-100">
                            <tr>
                              <th className="p-2.5">Rango de Fechas</th>
                              <th className="p-2.5 text-center">Días</th>
                              <th className="p-2.5">Período / Detalle</th>
                              <th className="p-2.5">Origen</th>
                              <th className="p-2.5">Registrado Por</th>
                              <th className="p-2.5 text-right">Acción</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {vacInfoModal.periodos.map(p => (
                              <tr key={p.id} className="hover:bg-amber-50/30 transition-colors">
                                <td className="p-2.5 font-mono font-medium text-gray-800">
                                  {p.fecha_inicio} al {p.fecha_fin}
                                </td>
                                <td className="p-2.5 text-center">
                                  <span className="font-black text-red-600 bg-red-50 px-2 py-0.5 rounded-full border border-red-100">
                                    {p.dias} días
                                  </span>
                                </td>
                                <td className="p-2.5 text-gray-700">
                                  <strong className="block font-semibold">{p.periodo_correspondiente || 'Vacaciones'}</strong>
                                  {p.observaciones && <span className="text-[10px] text-gray-400 italic block">{p.observaciones}</span>}
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    p.tipo_registro === 'Solicitud Aprobada' 
                                      ? 'bg-green-100 text-green-700' 
                                      : 'bg-blue-100 text-blue-700'
                                  }`}>
                                    {p.tipo_registro || 'Histórico'}
                                  </span>
                                </td>
                                <td className="p-2.5 text-gray-400 text-[11px]">
                                  {p.registrado_por || 'Gerencia'}
                                </td>
                                <td className="p-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setPeriodoAEliminar(p)}
                                    className="text-gray-400 hover:text-red-600 p-1.5 rounded-lg hover:bg-red-50 transition-colors"
                                    title="Eliminar este período"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* AGUINALDO Y LIQUIDACIÓN PROYECTADA */}
                  <div className="bg-blue-50/70 p-4 rounded-2xl border border-blue-200 space-y-2">
                    <h4 className="font-bold text-blue-900 text-sm flex items-center gap-2">
                      <Award size={18} className="text-blue-700" /> Prestaciones y Liquidación Proyectada
                    </h4>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="bg-white p-3.5 rounded-xl border border-blue-100 shadow-sm">
                        <span className="text-xs text-gray-500 font-bold block">Aguinaldo Acumulado (Art. 93):</span>
                        <strong className="text-lg text-emerald-700 font-black block mt-0.5">
                          C$ {prestModal.aguinaldoAcumulado}
                        </strong>
                        <p className="text-[10px] text-gray-400 mt-0.5">Décimo tercer mes proporcional a la fecha</p>
                      </div>

                      <div className="bg-white p-3.5 rounded-xl border border-blue-100 shadow-sm">
                        <span className="text-xs text-gray-500 font-bold block">Indemnización Antigüedad (Art. 45):</span>
                        <strong className="text-lg text-blue-800 font-black block mt-0.5">
                          C$ {prestModal.indemnizacionMonto}
                        </strong>
                        <p className="text-[10px] text-gray-400 mt-0.5">
                          {antigModal.tieneFecha ? `Equivalente a ${prestModal.mesesIndemnizacion} meses de salario` : 'Requiere fecha de ingreso'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {expedienteTab === 'acceso' && (
                <div className="space-y-5">
                  <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-4">
                    <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                      <KeyRound size={18} className="text-blue-600" /> Credenciales y Rol del Sistema
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Usuario (Login)</label>
                        <input
                          type="text"
                          value={formExpediente.usuario || ''}
                          onChange={e => setFormExpediente({ ...formExpediente, usuario: e.target.value })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono font-bold"
                          placeholder="ej. carlos.mendez"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cambiar Contraseña</label>
                        <input
                          type="password"
                          value={formExpediente.password || ''}
                          onChange={e => setFormExpediente({ ...formExpediente, password: e.target.value })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                          placeholder="Dejar vacío para no cambiar"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Rol en el Sistema</label>
                        <select
                          value={formExpediente.rol || 'Usuario'}
                          onChange={e => setFormExpediente({ ...formExpediente, rol: e.target.value })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-bold"
                        >
                          <option value="SuperAdmin">SuperAdmin (Acceso Total)</option>
                          <option value="Administrador">Administrador</option>
                          <option value="Cajero">Cajero</option>
                          <option value="Mecánico">Mecánico</option>
                          <option value="Vendedor">Vendedor</option>
                          <option value="Usuario">Usuario General</option>
                        </select>
                      </div>
                    </div>

                    <div className="p-3 bg-white rounded-xl border border-blue-100 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-gray-800 block">Facturación Multi-Sucursal</span>
                        <p className="text-[11px] text-gray-500">
                          Permite a este cajero/vendedor emitir facturas consumiendo inventario de cualquier sucursal sin salir de la pantalla.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(formExpediente.permite_multisucursal)}
                        onChange={e => setFormExpediente({ ...formExpediente, permite_multisucursal: e.target.checked })}
                        className="w-5 h-5 text-blue-600 rounded cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Checklist de Permisos Granulares */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                        <ShieldCheck size={18} className="text-blue-600" /> Permisos Granulares por Módulo
                      </h4>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const todos = Object.values(PERMISOS_CATEGORIAS).flat().map(p => p.id);
                            setFormExpediente({ ...formExpediente, permisos: todos });
                          }}
                          className="text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          Marcar Todos
                        </button>
                        <span className="text-gray-300">|</span>
                        <button
                          type="button"
                          onClick={() => setFormExpediente({ ...formExpediente, permisos: [] })}
                          className="text-[11px] font-bold text-gray-500 hover:underline"
                        >
                          Desmarcar Todos
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {Object.entries(PERMISOS_CATEGORIAS).map(([catNombre, permsList]) => (
                        <div key={catNombre} className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                          <h5 className="text-xs font-bold text-gray-700 uppercase mb-2 border-b border-gray-200 pb-1">
                            {catNombre}
                          </h5>
                          <div className="space-y-1.5">
                            {permsList.map(p => {
                              const checked = (formExpediente.permisos || []).includes(p.id);
                              return (
                                <label key={p.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer hover:bg-white p-1 rounded transition-colors">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={e => {
                                      const current = formExpediente.permisos || [];
                                      const updated = e.target.checked
                                        ? [...current, p.id]
                                        : current.filter(x => x !== p.id);
                                      setFormExpediente({ ...formExpediente, permisos: updated });
                                    }}
                                    className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                                  />
                                  <span>{p.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsExpedienteModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2 rounded-xl text-sm shadow-md shadow-blue-200 transition-all"
                >
                  Guardar Cambios
                </button>
              </div>
            </form>

          </div>
        </div>
      )}

      {/* MODAL REGISTRAR DEUDA MANUAL */}
      {isDeudaModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
              <h3 className="font-bold text-base sm:text-lg text-gray-800 flex items-center gap-2">
                <HandCoins className="text-purple-600" /> Registrar Deuda / Adelanto
              </h3>
              <button
                type="button"
                onClick={() => setIsDeudaModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>
            <form onSubmit={guardarDeudaManual} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Empleado *</label>
                  <TokenizedSearchSelect
                    options={usuarios.map(u => ({
                      id: u.id,
                      value: u.id,
                      label: u.nombre_completo,
                      sublabel: [u.funcion, u.cedula ? `Céd: ${u.cedula}` : '', u.telefono ? `Tel: ${u.telefono}` : ''].filter(Boolean).join(' • '),
                      searchFields: [u.nombre_completo, u.usuario, u.funcion, u.cedula, u.telefono]
                    }))}
                    value={deudaForm.id_empleado}
                    onChange={sel => setDeudaForm({ ...deudaForm, id_empleado: sel ? (sel.id || sel.value) : '' })}
                    placeholder="Buscar empleado por nombre, cargo o cédula..."
                    icon={User}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Tipo</label>
                  <select required value={deudaForm.tipo} onChange={e => {
                    const newTipo = e.target.value;
                    setDeudaForm(prev => ({
                      ...prev, 
                      tipo: newTipo, 
                      cuota_por_pago: newTipo === 'Adelanto' ? prev.monto_total : prev.cuota_por_pago 
                    }));
                  }} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm">
                    <option value="Adelanto">Adelanto (Deducción Única en Próximo Pago)</option>
                    <option value="Préstamo">Préstamo (Pago en Cuotas)</option>
                    <option value="Crédito">Crédito de Producto (Pago en Cuotas)</option>
                  </select>
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Monto Total (C$)</label>
                    <input required type="text" inputMode="decimal" lang="en-US" autoComplete="off" value={deudaForm.monto_total} onChange={e => {
                      const newMonto = sanitizeDecimalInput(e.target.value, 2);
                      setDeudaForm({
                        ...deudaForm, 
                        monto_total: newMonto,
                        cuota_por_pago: deudaForm.tipo === 'Adelanto' ? newMonto : deudaForm.cuota_por_pago
                      });
                    }} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm font-bold" placeholder="Ej: 500.00" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cuota x Pago (C$)</label>
                    <input required type="text" inputMode="decimal" lang="en-US" autoComplete="off" value={deudaForm.cuota_por_pago} onChange={e => setDeudaForm({...deudaForm, cuota_por_pago: sanitizeDecimalInput(e.target.value, 2)})} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm font-bold" placeholder="Ej: 100.00" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Motivo / Descripción</label>
                  <input type="text" value={deudaForm.motivo} onChange={e => setDeudaForm({...deudaForm, motivo: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm" placeholder="Ej: Adelanto por emergencia familiar" />
                </div>

                {/* ORIGEN DEL DESEMBOLSO (CAJA / BANCO / GERENCIA) */}
                <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-purple-950 mb-1 uppercase">¿De dónde sale el dinero?</label>
                    <select
                      value={deudaForm.origen_desembolso}
                      onChange={e => setDeudaForm(prev => ({ ...prev, origen_desembolso: e.target.value }))}
                      className="w-full border border-purple-200 bg-white p-2.5 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-purple-500"
                    >
                      <option value="caja_pos">Caja POS Abierta (descuenta efectivo del turno)</option>
                      <option value="banco">Cuenta Bancaria / Transferencia (descuenta saldo bancario)</option>
                      <option value="caja_gerencia">Caja General de Gerencia (egreso directo en Contabilidad)</option>
                      <option value="sin_desembolso">Sin salida de efectivo (crédito de producto / registro previo)</option>
                    </select>
                  </div>

                  {deudaForm.origen_desembolso === 'caja_pos' && (
                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 mb-1 uppercase">Turno de Caja POS Abierto *</label>
                      {turnosAbiertos.length === 0 ? (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-2 rounded-lg font-medium">
                          No hay ninguna caja POS abierta en este momento. Selecciona "Caja General de Gerencia" o "Cuenta Bancaria".
                        </p>
                      ) : (
                        <select
                          value={deudaForm.id_turno}
                          onChange={e => {
                            const t = turnosAbiertos.find(x => x.id === e.target.value);
                            setDeudaForm(prev => ({
                              ...prev,
                              id_turno: e.target.value,
                              sucursal: t?.sucursal || prev.sucursal
                            }));
                          }}
                          className="w-full border border-purple-200 bg-white p-2 rounded-xl text-xs font-semibold outline-none"
                        >
                          <option value="">-- Seleccionar caja abierta --</option>
                          {turnosAbiertos.map(t => (
                            <option key={t.id} value={t.id}>
                              [{formatSucursalLabel(t.sucursal, sucursalesList)}] {t.numero_turno || t.codigo_caja || 'Caja'} • Cajero: {t.cajero_nombre || 'N/A'}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {deudaForm.origen_desembolso === 'banco' && (
                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 mb-1 uppercase">Cuenta Bancaria *</label>
                      {cuentasBancarias.length === 0 ? (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-2 rounded-lg font-medium">
                          No hay cuentas bancarias activas registradas en Contabilidad.
                        </p>
                      ) : (
                        <select
                          value={deudaForm.id_cuenta_bancaria}
                          onChange={e => setDeudaForm(prev => ({ ...prev, id_cuenta_bancaria: e.target.value }))}
                          className="w-full border border-purple-200 bg-white p-2 rounded-xl text-xs font-semibold outline-none"
                        >
                          <option value="">-- Seleccionar cuenta --</option>
                          {cuentasBancarias.map(c => (
                            <option key={c.id} value={c.id}>
                              {c.alias || c.nombre_banco || c.banco} (Saldo: C$ {Number(c.saldo_actual ?? c.saldo_inicial ?? 0).toFixed(2)})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 mb-1 uppercase">Sucursal</label>
                      <select
                        value={deudaForm.sucursal}
                        onChange={e => setDeudaForm(prev => ({ ...prev, sucursal: e.target.value }))}
                        className="w-full border border-purple-200 bg-white p-2 rounded-xl text-xs font-semibold outline-none"
                      >
                        {sucursalesList.length > 0 ? (
                          sucursalesList.map(s => (
                            <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                          ))
                        ) : (
                          <>
                            <option value="SUC-01">CENTRAL (SUC-01)</option>
                            <option value="SUC-02">SUR (SUC-02)</option>
                          </>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 mb-1 uppercase">Comprobante (Opc.)</label>
                      <input
                        type="text"
                        value={deudaForm.comprobante}
                        onChange={e => setDeudaForm(prev => ({ ...prev, comprobante: e.target.value }))}
                        placeholder="Vale o ref."
                        className="w-full border border-purple-200 bg-white p-2 rounded-xl text-xs outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsDeudaModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100">Cancelar</button>
                <button type="submit" className="bg-purple-600 hover:bg-purple-700 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md shadow-purple-200">Registrar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RECHAZO DE SOLICITUD */}
      {solicitudARechazar && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-red-100 bg-red-50/50 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-base sm:text-lg text-gray-800 flex items-center gap-2">
                <AlertCircle className="text-red-500" /> Rechazar Solicitud
              </h3>
              <button
                onClick={() => setSolicitudARechazar(null)}
                className="text-gray-400 hover:text-gray-600 text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-gray-500">
                Indica la razón por la que no es posible aprobar esta solicitud de <strong>{solicitudARechazar.tipo}</strong> para <strong>{solicitudARechazar.nombre_empleado}</strong>.
              </p>
              <textarea
                required
                rows="3"
                value={motivoRechazo}
                onChange={e => setMotivoRechazo(e.target.value)}
                placeholder="Ej: Fechas no disponibles debido a alta demanda de trabajo en taller..."
                className="w-full border p-3 rounded-xl text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
              <button
                onClick={() => setSolicitudARechazar(null)}
                className="px-4 py-2 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarRechazo}
                className="bg-red-600 hover:bg-red-700 text-white font-bold px-5 py-2 rounded-xl text-sm shadow-md shadow-red-200"
              >
                Confirmar Rechazo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL REGISTRAR PERÍODO DE VACACIONES (HISTÓRICO O ASENTADO) */}
      {isPeriodoModalOpen && selectedExpediente && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 bg-gradient-to-r from-amber-600 to-amber-700 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-bold text-base sm:text-lg flex items-center gap-2">
                  <CalendarPlus size={20} /> Asentar Período de Vacaciones
                </h3>
                <p className="text-xs text-amber-100">
                  Empleado: {selectedExpediente.nombre_completo}
                  {empCalculoModal?.fecha_ingreso ? ` (Ingreso: ${empCalculoModal.fecha_ingreso})` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPeriodoModalOpen(false)}
                className="text-white/80 hover:text-white p-1 rounded-full text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleGuardarPeriodoVacaciones} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 leading-relaxed">
                  <strong>Norma de Integridad:</strong> Para que el expediente laboral sea creíble y auditable, especifique las fechas exactas en que el colaborador tomó su descanso dentro de su relación de trabajo.
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Fecha de Inicio *</label>
                    <input
                      required
                      type="date"
                      value={periodoForm.fecha_inicio}
                      onChange={e => handlePeriodoFechaChange('fecha_inicio', e.target.value)}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Fecha de Fin *</label>
                    <input
                      required
                      type="date"
                      value={periodoForm.fecha_fin}
                      onChange={e => handlePeriodoFechaChange('fecha_fin', e.target.value)}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 font-bold"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-bold text-gray-700 uppercase">Días a Descontar *</label>
                    <span className="text-[11px] text-gray-400">Calculado por rango de fechas</span>
                  </div>
                  <input
                    required
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={periodoForm.dias}
                    onChange={e => setPeriodoForm({ ...periodoForm, dias: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-base outline-none focus:ring-2 focus:ring-amber-500 font-black text-red-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Período / Motivo *</label>
                  <input
                    required
                    type="text"
                    placeholder="Ej: Período 2023 - 2024, Vacaciones Diciembre 2024..."
                    value={periodoForm.periodo_correspondiente}
                    onChange={e => setPeriodoForm({ ...periodoForm, periodo_correspondiente: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Observaciones / Soporte</label>
                  <textarea
                    rows="2"
                    placeholder="Observaciones de autorización, memo o constancia física..."
                    value={periodoForm.observaciones}
                    onChange={e => setPeriodoForm({ ...periodoForm, observaciones: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsPeriodoModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-6 py-2 rounded-xl text-sm shadow-md shadow-amber-200 transition-all active:scale-95"
                >
                  Guardar Período
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMAR ELIMINACIÓN DE PERÍODO DE VACACIONES */}
      {periodoAEliminar && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-red-100 bg-red-50/50 flex justify-between items-center shrink-0">
              <h3 className="font-bold text-base sm:text-lg text-gray-800 flex items-center gap-2">
                <AlertCircle className="text-red-500" /> Eliminar Registro de Vacaciones
              </h3>
              <button
                type="button"
                onClick={() => setPeriodoAEliminar(null)}
                className="text-gray-400 hover:text-gray-600 text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <p className="text-sm text-gray-600">
                ¿Está seguro de eliminar el período registrado del <strong>{periodoAEliminar.fecha_inicio}</strong> al <strong>{periodoAEliminar.fecha_fin}</strong> (<strong>{periodoAEliminar.dias} días</strong>)?
              </p>
              <p className="text-xs text-amber-700 bg-amber-50 p-3 rounded-xl border border-amber-200">
                Los <strong>{periodoAEliminar.dias} días</strong> se reintegrarán automáticamente al saldo disponible de vacaciones del colaborador.
              </p>
            </div>
            <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setPeriodoAEliminar(null)}
                className="px-4 py-2 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmarEliminarPeriodo}
                className="bg-red-600 hover:bg-red-700 text-white font-bold px-5 py-2 rounded-xl text-sm shadow-md shadow-red-200"
              >
                Sí, Eliminar Período
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL REGISTRAR NUEVO COLABORADOR Y ACCESO AL SISTEMA */}
      {isNuevoUsuarioModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-4xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 max-h-[94vh] flex flex-col">
            <div className="p-4 sm:p-6 bg-gradient-to-r from-blue-900 to-indigo-900 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-black text-lg sm:text-xl flex items-center gap-2">
                  <UserPlus className="text-blue-300" size={22} />
                  Nuevo Colaborador y Acceso al Sistema
                </h3>
                <p className="text-xs text-blue-200 mt-0.5">
                  Registro integral de RRHH, expediente laboral, asignación de caja y credenciales de usuario
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsNuevoUsuarioModalOpen(false)}
                className="text-white/70 hover:text-white p-1 rounded-full hover:bg-white/10 text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveNuevoColaborador} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1">
                
                {/* 1. DATOS PERSONALES */}
                <div className="space-y-3">
                  <h4 className="font-black text-sm text-gray-800 uppercase tracking-wider flex items-center gap-2 border-b pb-2">
                    <User size={16} className="text-blue-600" /> 1. Datos Personales y de Identificación
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Nombre Completo *</label>
                      <input
                        required
                        type="text"
                        placeholder="Ej. Juan Pérez López"
                        value={nuevoUsuarioForm.nombre_completo}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, nombre_completo: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cédula de Identidad</label>
                      <input
                        type="text"
                        placeholder="001-000000-0000A"
                        value={nuevoUsuarioForm.cedula}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, cedula: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Teléfono</label>
                      <input
                        type="text"
                        placeholder="+505 8888-8888"
                        value={nuevoUsuarioForm.telefono}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, telefono: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Fecha de Ingreso Laboral *</label>
                      <input
                        required
                        type="date"
                        value={nuevoUsuarioForm.fecha_ingreso}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, fecha_ingreso: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Contacto de Emergencia</label>
                      <input
                        type="text"
                        placeholder="Nombre y teléfono..."
                        value={nuevoUsuarioForm.contacto_emergencia}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, contacto_emergencia: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Dirección Domiciliar</label>
                    <input
                      type="text"
                      placeholder="Dirección del colaborador..."
                      value={nuevoUsuarioForm.direccion}
                      onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, direccion: e.target.value })}
                      className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* 2. DATOS LABORALES Y SALARIO */}
                <div className="space-y-3">
                  <h4 className="font-black text-sm text-gray-800 uppercase tracking-wider flex items-center gap-2 border-b pb-2">
                    <Briefcase size={16} className="text-indigo-600" /> 2. Cargo, Esquema Salarial y Caja
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Puesto / Función *</label>
                      <select
                        value={nuevoUsuarioForm.funcion}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, funcion: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-medium"
                      >
                        <option value="Mecánico">Mecánico</option>
                        <option value="Cajero">Cajero</option>
                        <option value="Vendedor">Vendedor</option>
                        <option value="Gerente">Gerente</option>
                        <option value="Auxiliar">Auxiliar</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Sucursal Base</label>
                      <select
                        value={nuevoUsuarioForm.id_sucursal}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, id_sucursal: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                      >
                        {sucursalesList.map(s => (
                          <option key={s.id} value={s.id}>{s.nombre} ({s.id})</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Esquema Salarial</label>
                      <select
                        value={nuevoUsuarioForm.tipo_salario}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, tipo_salario: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-bold text-blue-900"
                      >
                        <option value="Comisión">Comisión (%)</option>
                        <option value="Fijo">Salario Fijo (C$)</option>
                        <option value="Mixto">Mixto (Fijo + Comisión)</option>
                      </select>
                    </div>
                  </div>

                  {/* Campos salariales dinámicos */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    {nuevoUsuarioForm.tipo_salario === 'Fijo' && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Salario Fijo Mensual (C$)</label>
                        <input
                          type="number"
                          value={nuevoUsuarioForm.salario_base}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, salario_base: e.target.value })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                          placeholder="0.00"
                        />
                      </div>
                    )}

                    {nuevoUsuarioForm.tipo_salario === 'Comisión' && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">% Comisión sobre Servicios / Ventas</label>
                        <input
                          type="number"
                          value={nuevoUsuarioForm.porcentaje_comision}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, porcentaje_comision: e.target.value })}
                          className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                          placeholder="50"
                        />
                      </div>
                    )}

                    {nuevoUsuarioForm.tipo_salario === 'Mixto' && (
                      <>
                        <div>
                          <label className="block text-xs font-bold text-blue-800 mb-1 uppercase">Salario Base Fijo (C$)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={nuevoUsuarioForm.salario_base}
                            onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, salario_base: sanitizeDecimalInput(e.target.value, 2) })}
                            className="w-full border border-blue-300 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                            placeholder="0.00"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-blue-800 mb-1 uppercase">% Comisión por Servicios</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={nuevoUsuarioForm.porcentaje_comision}
                            onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, porcentaje_comision: sanitizeDecimalInput(e.target.value, 2) })}
                            className="w-full border border-blue-300 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                            placeholder="50"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Asignación de caja registradora */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase flex items-center gap-1.5 text-blue-700">
                      <Store size={15} /> Caja Registradora Asignada
                    </label>
                    <select
                      value={nuevoUsuarioForm.id_caja_asignada}
                      onChange={e => {
                        const val = e.target.value;
                        const cSel = cajas.find(c => c.id === val);
                        setNuevoUsuarioForm({
                          ...nuevoUsuarioForm,
                          id_caja_asignada: val,
                          nombre_caja_asignada: cSel ? `${cSel.codigo} - ${cSel.nombre}` : ''
                        });
                      }}
                      className="w-full border border-blue-300 bg-blue-50/40 p-2 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- Sin Caja Asignada (No podrá facturar en POS) --</option>
                      {cajas.map(c => {
                        const enUso = c.usuario_asignado_id && c.usuario_asignado_nombre;
                        return (
                          <option key={c.id} value={c.id}>
                            {c.codigo} - {c.nombre} ({c.sucursal_id || 'SUC-01'}) {enUso ? `[En uso por: ${c.usuario_asignado_nombre}]` : ''}
                          </option>
                        );
                      })}
                    </select>
                    <p className="text-[11px] text-gray-500 mt-1">
                      Si el colaborador operará el POS (Cajero o Vendedor), es requisito vincular una caja para que pueda aperturar turno y emitir recibos.
                    </p>
                  </div>

                  {/* Parámetros de Planilla & Leyes */}
                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between border-b pb-1.5">
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <FileText size={15} className="text-blue-600" /> Parámetros de Planilla & Deducciones de Ley
                      </span>
                      <span className="text-[10px] text-gray-500 font-medium">Leyes Laborales Nicaragua</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Periodicidad de Pago</label>
                        <select
                          value={nuevoUsuarioForm.periodicidad_pago || 'Quincenal'}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, periodicidad_pago: e.target.value })}
                          className="w-full border p-2 rounded-xl text-xs bg-white font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="Quincenal">Quincenal (Cada 15 días)</option>
                          <option value="Semanal">Semanal (Cada 7 días)</option>
                          <option value="Mensual">Mensual (Mes Completo)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Base Deducción INSS (Mecánicos)</label>
                        <select
                          disabled={!nuevoUsuarioForm.aplica_inss}
                          value={nuevoUsuarioForm.base_calculo_inss || 'salario_base'}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, base_calculo_inss: e.target.value })}
                          className={`w-full border p-2 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500 font-bold ${
                            nuevoUsuarioForm.aplica_inss ? 'bg-white text-gray-800' : 'bg-gray-100 text-gray-400'
                          }`}
                        >
                          <option value="salario_base">Sobre Salario Base</option>
                          <option value="comisiones">Sobre Comisiones Ganadas</option>
                          <option value="ambos">Sobre Ambos (Base + Comisiones)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <label className="flex items-start gap-2.5 p-2 rounded-lg border bg-white cursor-pointer hover:border-blue-300 transition-colors">
                        <input
                          type="checkbox"
                          checked={Boolean(nuevoUsuarioForm.aplica_inss)}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, aplica_inss: e.target.checked })}
                          className="w-4 h-4 mt-0.5 text-blue-600 rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-bold text-gray-800 block">Deducción INSS Laboral (7%)</span>
                          <span className="text-[10px] text-gray-500 block">Cotizante en Seguridad Social</span>
                        </div>
                      </label>

                      <label className="flex items-start gap-2.5 p-2 rounded-lg border bg-white cursor-pointer hover:border-blue-300 transition-colors">
                        <input
                          type="checkbox"
                          checked={Boolean(nuevoUsuarioForm.aplica_ir)}
                          onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, aplica_ir: e.target.checked })}
                          className="w-4 h-4 mt-0.5 text-blue-600 rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-bold text-gray-800 block">Retención IR Laboral</span>
                          <span className="text-[10px] text-gray-500 block">Art. 23 Ley 822 (Exento &lt; C$100k/año)</span>
                        </div>
                      </label>
                    </div>
                  </div>
                </div>

                {/* 3. ACCESO AL SISTEMA Y PERMISOS */}
                <div className="space-y-3">
                  <h4 className="font-black text-sm text-gray-800 uppercase tracking-wider flex items-center gap-2 border-b pb-2">
                    <KeyRound size={16} className="text-emerald-600" /> 3. Credenciales de Acceso y Permisos (Sistema)
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Usuario (Login) *</label>
                      <input
                        required
                        type="text"
                        placeholder="ej. juan.perez"
                        value={nuevoUsuarioForm.usuario}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, usuario: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono font-bold"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Contraseña Inicial *</label>
                      <input
                        required
                        type="password"
                        placeholder="Contraseña de acceso"
                        value={nuevoUsuarioForm.password}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, password: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Rol de Sistema</label>
                      <select
                        value={nuevoUsuarioForm.rol}
                        onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, rol: e.target.value })}
                        className="w-full border p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white font-bold"
                      >
                        <option value="SuperAdmin">SuperAdmin (Acceso Total)</option>
                        <option value="Administrador">Administrador</option>
                        <option value="Cajero">Cajero</option>
                        <option value="Mecánico">Mecánico</option>
                        <option value="Vendedor">Vendedor</option>
                        <option value="Usuario">Usuario General</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3 bg-blue-50/50 rounded-xl border border-blue-200 flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-blue-900 block">Facturación Multi-Sucursal</span>
                      <p className="text-[11px] text-blue-700">
                        Habilitar la opción de facturar productos con existencias en otras sucursales sin salir de la factura.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(nuevoUsuarioForm.permite_multisucursal)}
                      onChange={e => setNuevoUsuarioForm({ ...nuevoUsuarioForm, permite_multisucursal: e.target.checked })}
                      className="w-5 h-5 text-blue-600 rounded cursor-pointer"
                    />
                  </div>

                  {/* Checklist permisos */}
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <h5 className="font-bold text-gray-800 text-xs uppercase flex items-center gap-1.5">
                        <ShieldCheck size={16} className="text-blue-600" /> Permisos por Módulo
                      </h5>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const todos = Object.values(PERMISOS_CATEGORIAS).flat().map(p => p.id);
                            setNuevoUsuarioForm({ ...nuevoUsuarioForm, permisos: todos });
                          }}
                          className="text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          Marcar Todos
                        </button>
                        <span className="text-gray-300">|</span>
                        <button
                          type="button"
                          onClick={() => setNuevoUsuarioForm({ ...nuevoUsuarioForm, permisos: [] })}
                          className="text-[11px] font-bold text-gray-500 hover:underline"
                        >
                          Desmarcar Todos
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {Object.entries(PERMISOS_CATEGORIAS).map(([catNombre, permsList]) => (
                        <div key={catNombre} className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                          <h6 className="text-[11px] font-bold text-gray-600 uppercase mb-2 border-b border-gray-200 pb-1">
                            {catNombre}
                          </h6>
                          <div className="space-y-1.5">
                            {permsList.map(p => {
                              const checked = (nuevoUsuarioForm.permisos || []).includes(p.id);
                              return (
                                <label key={p.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer hover:bg-white p-1 rounded transition-colors">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={e => {
                                      const current = nuevoUsuarioForm.permisos || [];
                                      const updated = e.target.checked
                                        ? [...current, p.id]
                                        : current.filter(x => x !== p.id);
                                      setNuevoUsuarioForm({ ...nuevoUsuarioForm, permisos: updated });
                                    }}
                                    className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                                  />
                                  <span>{p.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsNuevoUsuarioModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2 rounded-xl text-sm shadow-md shadow-blue-200 transition-all flex items-center gap-2"
                >
                  <UserPlus size={16} /> Crear Colaborador y Acceso
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL UNIFICADO: APROBAR SOLICITUD O VINCULAR SALIDA DE CAJA/BANCO A DEUDA EXISTENTE */}
      {desembolsoModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-gradient-to-r from-emerald-700 to-teal-700 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <Landmark size={20} />
                <div>
                  <h3 className="font-black text-base sm:text-lg leading-tight">
                    {desembolsoModal.mode === 'aprobar_solicitud'
                      ? `Aprobar ${desembolsoModal.tipo} y Descontar Fondos`
                      : `Registrar Salida de Dinero (${desembolsoModal.tipo})`}
                  </h3>
                  <p className="text-xs text-emerald-100">
                    Colaborador: {desembolsoModal.empleadoNombre}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDesembolsoModal(null)}
                className="text-white/80 hover:text-white text-xl font-bold leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmarDesembolso} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold uppercase text-emerald-800 block">{desembolsoModal.tipo}</span>
                    {desembolsoModal.motivo && (
                      <span className="text-xs text-gray-600 block mt-0.5">{desembolsoModal.motivo}</span>
                    )}
                  </div>
                  <span className="text-2xl font-black text-emerald-700 shrink-0">
                    C$ {Number(desembolsoModal.monto || 0).toFixed(2)}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1.5">
                    ¿De dónde sale el dinero entregado? *
                  </label>
                  <select
                    value={desembolsoModal.origen_desembolso}
                    onChange={e => setDesembolsoModal(prev => ({ ...prev, origen_desembolso: e.target.value }))}
                    className="w-full border border-gray-300 bg-white p-2.5 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="caja_pos">Caja POS Abierta (descuenta efectivo del turno)</option>
                    <option value="banco">Cuenta Bancaria / Transferencia (descuenta saldo bancario)</option>
                    <option value="caja_gerencia">Caja General de Gerencia (egreso en Contabilidad)</option>
                    <option value="sin_desembolso">Sin salida de efectivo ahora (crédito de producto / registro previo)</option>
                  </select>
                </div>

                {desembolsoModal.origen_desembolso === 'caja_pos' && (
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Seleccionar Caja POS Abierta *</label>
                    {turnosAbiertos.length === 0 ? (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded-xl font-medium">
                        No hay cajas POS abiertas actualmente. Elige <strong>Caja General de Gerencia</strong> o <strong>Cuenta Bancaria</strong>, o abre la caja primero.
                      </div>
                    ) : (
                      <select
                        required
                        value={desembolsoModal.id_turno}
                        onChange={e => {
                          const t = turnosAbiertos.find(x => x.id === e.target.value);
                          setDesembolsoModal(prev => ({
                            ...prev,
                            id_turno: e.target.value,
                            sucursal: t?.sucursal || prev.sucursal
                          }));
                        }}
                        className="w-full border border-emerald-300 bg-emerald-50/40 p-2.5 rounded-xl text-xs sm:text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">-- Seleccionar turno abierto --</option>
                        {turnosAbiertos.map(t => (
                          <option key={t.id} value={t.id}>
                            [{formatSucursalLabel(t.sucursal, sucursalesList)}] {t.numero_turno || t.codigo_caja || 'Caja'} • Cajero: {t.cajero_nombre || 'N/A'}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                {desembolsoModal.origen_desembolso === 'banco' && (
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Seleccionar Cuenta Bancaria *</label>
                    {cuentasBancarias.length === 0 ? (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded-xl font-medium">
                        No hay cuentas bancarias activas configuradas en Contabilidad.
                      </div>
                    ) : (
                      <select
                        required
                        value={desembolsoModal.id_cuenta_bancaria}
                        onChange={e => setDesembolsoModal(prev => ({ ...prev, id_cuenta_bancaria: e.target.value }))}
                        className="w-full border border-blue-300 bg-blue-50/40 p-2.5 rounded-xl text-xs sm:text-sm font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">-- Seleccionar cuenta --</option>
                        {cuentasBancarias.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.alias || c.nombre_banco || c.banco} (Disponible: C$ {Number(c.saldo_actual ?? c.saldo_inicial ?? 0).toFixed(2)})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1 flex items-center gap-1">
                      <Building2 size={12} /> Sucursal
                    </label>
                    <select
                      value={desembolsoModal.sucursal}
                      onChange={e => setDesembolsoModal(prev => ({ ...prev, sucursal: e.target.value }))}
                      className="w-full border border-gray-200 bg-white p-2.5 rounded-xl text-xs sm:text-sm font-semibold outline-none"
                    >
                      {sucursalesList.length > 0 ? (
                        sucursalesList.map(s => (
                          <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                        ))
                      ) : (
                        <>
                          <option value="SUC-01">Taller y Repuestos El Mingo (CENTRAL)</option>
                          <option value="SUC-02">Repuestos El Mingo (SUR)</option>
                        </>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Comprobante / Vale (Opc.)</label>
                    <input
                      type="text"
                      value={desembolsoModal.comprobante}
                      onChange={e => setDesembolsoModal(prev => ({ ...prev, comprobante: e.target.value }))}
                      placeholder="Ej: Vale #001"
                      className="w-full border border-gray-200 bg-white p-2.5 rounded-xl text-xs sm:text-sm outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setDesembolsoModal(null)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 text-sm font-medium hover:bg-gray-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={desembolsoSubmitting}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md shadow-emerald-200 cursor-pointer"
                >
                  {desembolsoSubmitting
                    ? 'Procesando...'
                    : desembolsoModal.mode === 'aprobar_solicitud'
                      ? 'Aprobar y Registrar Salida'
                      : 'Confirmar y Descontar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDICIÓN SUPERADMIN PARA DEUDAS DE EMPLEADO */}
      {/* MODAL ABONO / LIQUIDACIÓN DE DEUDA DE EMPLEADO */}
      {abonoDeuda && (() => {
        const empObj = usuarios.find(u => u.id === abonoDeuda.id_empleado);
        const empName = abonoDeuda.nombre_empleado || empObj?.nombre_completo || 'Empleado';
        const saldoActual = Number(abonoDeuda.saldo_pendiente || 0);
        const normMetodo = normalizePaymentMethod(abonoDeudaForm.metodo_pago);
        const esEfectivo = normMetodo === 'Efectivo';
        const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
        const selectableTurnos = getSelectableTurnos(turnosTodos, { includeClosedDays: isAdminOrSuper ? 14 : 0 });
        const openTurnos = selectableTurnos.filter(t => t.estado === 'Abierta');

        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in overflow-hidden">
            <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
              <div className="p-4 border-b border-emerald-100 bg-emerald-50 flex justify-between items-center">
                <div>
                  <h3 className="font-black text-base text-emerald-900 flex items-center gap-2">
                    <Banknote size={18} className="text-emerald-600" />
                    Abonar / Liquidar {abonoDeuda.tipo}
                  </h3>
                  <p className="text-xs text-emerald-700 font-medium">{empName}</p>
                </div>
                <button type="button" onClick={() => setAbonoDeuda(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl cursor-pointer">&times;</button>
              </div>
              <form onSubmit={handleSaveAbonoDeuda} className="p-5 space-y-3.5 overflow-y-auto">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Saldo Pendiente</span>
                    <span className="text-lg font-black text-rose-600">C$ {saldoActual.toFixed(2)}</span>
                    {abonoDeuda.desembolso_etiqueta && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">Origen: {abonoDeuda.desembolso_etiqueta}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAbonoDeudaForm(p => ({ ...p, monto: saldoActual.toFixed(2) }))}
                    className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-black cursor-pointer"
                  >
                    Liquidar Total
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto a Devolver / Abonar (C$) *</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={abonoDeudaForm.monto}
                    onChange={(e) => setAbonoDeudaForm(p => ({ ...p, monto: sanitizeDecimalInput(e.target.value, 2) }))}
                    className="w-full border border-emerald-300 bg-emerald-50/30 p-2.5 rounded-xl text-base font-black text-emerald-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago *</label>
                  <select
                    value={abonoDeudaForm.metodo_pago}
                    onChange={(e) => setAbonoDeudaForm(p => ({
                      ...p,
                      metodo_pago: e.target.value,
                      destino_efectivo: '',
                      id_turno: ''
                    }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia Bancaria</option>
                    <option value="Tarjeta">Tarjeta</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>

                {esEfectivo && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                        ¿A dónde ingresa el efectivo? *
                      </label>
                      <select
                        required
                        value={abonoDeudaForm.destino_efectivo}
                        onChange={(e) => setAbonoDeudaForm(p => ({
                          ...p,
                          destino_efectivo: e.target.value,
                          id_turno: e.target.value === 'caja_pos' ? (openTurnos[0]?.id || '') : ''
                        }))}
                        className="w-full border border-amber-300 bg-amber-50/40 p-2.5 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">— Seleccionar destino del efectivo —</option>
                        <option value="caja_pos">Turno de Caja POS</option>
                        <option value="caja_gerencia">Caja General / Gerencia</option>
                      </select>
                      <p className="text-[11px] text-gray-500 mt-1">
                        {openTurnos.length > 0
                          ? `Hay ${openTurnos.length} turno(s) abierto(s) disponible(s).`
                          : 'No hay turnos abiertos; puedes elegir Caja General o un turno cerrado reciente (Admin).'}
                      </p>
                    </div>

                    {abonoDeudaForm.destino_efectivo === 'caja_pos' && (
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Seleccionar Turno de Caja POS *</label>
                        <select
                          required
                          value={abonoDeudaForm.id_turno}
                          onChange={(e) => setAbonoDeudaForm(p => ({ ...p, id_turno: e.target.value }))}
                          className="w-full border border-gray-200 p-2.5 rounded-xl text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="">— Seleccionar turno —</option>
                          {selectableTurnos.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.numero_turno || t.id} · {formatSucursalLabel(t.sucursal, sucursalesList)} · {t.estado === 'Abierta' ? '🟢 Abierta' : '⚪ Cerrada'} ({t.cajero_nombre || t.cajero || 'Caja'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}

                {esBancario && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuenta Bancaria Destino *</label>
                      <select
                        required
                        value={abonoDeudaForm.id_cuenta_bancaria}
                        onChange={(e) => setAbonoDeudaForm(p => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                        className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">— Seleccionar cuenta bancaria —</option>
                        {cuentasBancarias.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.alias || c.banco} ({c.moneda || 'NIO'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Referencia / Comprobante</label>
                      <input
                        type="text"
                        value={abonoDeudaForm.referencia}
                        onChange={(e) => setAbonoDeudaForm(p => ({ ...p, referencia: e.target.value }))}
                        placeholder="N° de transferencia o voucher"
                        className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Observación (opcional)</label>
                  <input
                    type="text"
                    value={abonoDeudaForm.observacion}
                    onChange={(e) => setAbonoDeudaForm(p => ({ ...p, observacion: e.target.value }))}
                    placeholder="Ej. Devolución total del préstamo en efectivo"
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button type="button" onClick={() => setAbonoDeuda(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100 cursor-pointer">
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={abonoDeudaSubmitting}
                    className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white px-5 py-2 rounded-xl font-bold text-sm cursor-pointer"
                  >
                    {abonoDeudaSubmitting ? 'Guardando...' : 'Registrar Abono'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {editingDeuda && user?.rol === 'SuperAdmin' && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-indigo-50 flex justify-between items-center shrink-0">
              <h3 className="font-black text-base text-gray-800 flex items-center gap-2">
                <Edit3 size={18} className="text-indigo-600" /> Corregir Deuda / Adelanto (SuperAdmin)
              </h3>
              <button type="button" onClick={() => setEditingDeuda(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl">&times;</button>
            </div>
            <form onSubmit={handleSaveEditDeuda} className="p-5 space-y-3.5 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Empleado</label>
                <select
                  value={editDeudaForm.id_empleado}
                  onChange={(e) => setEditDeudaForm(p => ({ ...p, id_empleado: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                >
                  {usuarios.map(u => (
                    <option key={u.id} value={u.id}>{u.nombre_completo}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Tipo</label>
                  <select
                    value={editDeudaForm.tipo}
                    onChange={(e) => setEditDeudaForm(p => ({ ...p, tipo: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                  >
                    <option value="Adelanto">Adelanto</option>
                    <option value="Préstamo">Préstamo</option>
                    <option value="Crédito">Crédito</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Estado</label>
                  <select
                    value={editDeudaForm.estado}
                    onChange={(e) => setEditDeudaForm(p => ({ ...p, estado: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                  >
                    <option value="Activo">Activo</option>
                    <option value="Pagado">Pagado</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Original (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editDeudaForm.monto_total}
                    onChange={(e) => setEditDeudaForm(p => ({ ...p, monto_total: sanitizeDecimalInput(e.target.value, 2) }))}
                    className="w-full border border-gray-200 p-2 rounded-xl text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Cuota (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editDeudaForm.cuota_por_pago}
                    onChange={(e) => setEditDeudaForm(p => ({ ...p, cuota_por_pago: sanitizeDecimalInput(e.target.value, 2) }))}
                    className="w-full border border-gray-200 p-2 rounded-xl text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Pendiente (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editDeudaForm.saldo_pendiente}
                    onChange={(e) => setEditDeudaForm(p => ({ ...p, saldo_pendiente: sanitizeDecimalInput(e.target.value, 2) }))}
                    className="w-full border border-rose-300 bg-rose-50/40 p-2 rounded-xl text-sm font-black text-rose-700"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Sucursal</label>
                <select
                  value={editDeudaForm.sucursal}
                  onChange={(e) => setEditDeudaForm(p => ({ ...p, sucursal: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                >
                  {sucursalesList.map(s => (
                    <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo / Detalle</label>
                <input
                  type="text"
                  value={editDeudaForm.motivo}
                  onChange={(e) => setEditDeudaForm(p => ({ ...p, motivo: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setEditingDeuda(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100">Cancelar</button>
                <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl font-bold text-sm cursor-pointer">Guardar Corrección</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DETALLE COMPLETO DE PLANILLA */}
      {viewingNomina && (() => {
        const lines = Array.isArray(viewingNomina.detalles) ? viewingNomina.detalles : [];
        const isDraft = viewingNomina.estado === 'Borrador';
        const sumField = (k) => lines.reduce((s, l) => s + Number(l[k] || 0), 0);
        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in print:static print:bg-white print:p-0">
            <div className="bg-white rounded-2xl w-full max-w-6xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] print:max-h-none print:shadow-none">
              <div className="p-4 sm:p-5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 print:bg-white print:text-black print:border-b">
                <div>
                  <h3 className="font-black text-base sm:text-lg flex items-center gap-2">
                    <FileText size={20} className="text-sky-400 print:hidden" />
                    Detalle de Planilla ({viewingNomina.periodicidad || 'Quincenal'})
                  </h3>
                  <p className="text-xs text-slate-300 print:text-gray-600 mt-0.5">
                    Período: <strong>{formatDateNI(viewingNomina.fecha_inicio)} al {formatDateNI(viewingNomina.fecha_fin)}</strong> • Generada: {formatDateTimeNI(viewingNomina.fecha_generacion)} • Estado: <strong>{isDraft ? 'Borrador / En Revisión' : 'Aprobada y Pagada'}</strong>
                    {viewingNomina.rectificada && ` • Rectificada por ${viewingNomina.modificado_por || 'Admin'}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 print:hidden">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer size={15} /> Imprimir
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingNomina(null)}
                    className="p-1.5 rounded-xl hover:bg-white/15 cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto overflow-y-auto flex-1 custom-scrollbar">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-200 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-3">Colaborador</th>
                      <th className="px-3 py-3 text-right">Sueldo Base</th>
                      <th className="px-3 py-3 text-right text-green-700">Comisiones</th>
                      <th className="px-3 py-3 text-right text-emerald-700">Bonos (+)</th>
                      <th className="px-3 py-3 text-right text-purple-700">INSS (-)</th>
                      <th className="px-3 py-3 text-right text-amber-700">IR (-)</th>
                      <th className="px-3 py-3 text-right text-red-600">Deudas (-)</th>
                      <th className="px-3 py-3 text-right text-rose-700">Otros Desc. (-)</th>
                      <th className="px-3 py-3">Nota</th>
                      <th className="px-3 py-3 text-right text-blue-900 font-black">Neto a Pagar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {lines.map((l, idx) => (
                      <tr key={l.id_empleado || idx} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-gray-800">{l.nombre}</div>
                          <div className="text-[10px] text-gray-400">{l.tipo_salario || '-'}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">C$ {Number(l.sueldo_base || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-green-700">C$ {Number(l.comisiones || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-emerald-700">C$ {Number(l.bonos_extra || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-purple-800">C$ {Number(l.inss_laboral || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-amber-800">C$ {Number(l.ir || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-red-600">
                          <div>C$ {Number(l.deducciones_deudas || 0).toFixed(2)}</div>
                          {Array.isArray(l.detalles_deducciones) && l.detalles_deducciones.length > 0 && (
                            <div className="text-[9px] text-gray-400">
                              {l.detalles_deducciones.map(d => `${d.tipo}: C$${Number(d.monto_deducido || 0).toFixed(0)}`).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-rose-700">C$ {Number(l.otros_descuentos || 0).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-gray-500 whitespace-normal max-w-[180px]">{l.nota_ajuste || '-'}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-black text-blue-800 text-sm">C$ {Number(l.neto || 0).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-blue-50/70 font-black text-blue-950 border-t-2 border-blue-200 text-xs">
                    <tr>
                      <td className="px-3 py-3 uppercase">Totales ({lines.length}):</td>
                      <td className="px-3 py-3 text-right font-mono">C$ {sumField('sueldo_base').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-green-700">C$ {sumField('comisiones').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-emerald-800">C$ {sumField('bonos_extra').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-purple-800">C$ {sumField('inss_laboral').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-amber-800">C$ {sumField('ir').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-red-700">C$ {sumField('deducciones_deudas').toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-mono text-rose-800">C$ {sumField('otros_descuentos').toFixed(2)}</td>
                      <td></td>
                      <td className="px-3 py-3 text-right font-mono text-base text-blue-900">C$ {Number(viewingNomina.total_pagado || sumField('neto')).toFixed(2)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex flex-wrap justify-between items-center gap-2 shrink-0 print:hidden">
                <div className="flex items-center gap-2 flex-wrap">
                  {(isAdminOrSuper || isDraft) && (
                    <button
                      type="button"
                      onClick={() => handleOpenEditNomina(viewingNomina)}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 size={14} /> {isDraft ? 'Editar Borrador' : 'Rectificar Planilla'}
                    </button>
                  )}
                  {isAdminOrSuper && (
                    <button
                      type="button"
                      onClick={() => handleDeleteNomina(viewingNomina)}
                      className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={14} /> Eliminar y Revertir
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setViewingNomina(null)}
                  className="px-4 py-2 rounded-xl bg-gray-200 hover:bg-gray-300 text-gray-700 text-xs font-bold cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
}
