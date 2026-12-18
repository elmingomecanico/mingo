export const normPersonText = (v) =>
  String(v || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

export const normCedula = (v) =>
  String(v || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();

export const findMatchingEmployeeForClient = (cliente, empleados = []) => {
  if (!cliente || !Array.isArray(empleados) || empleados.length === 0) return null;

  if (cliente.id_empleado) {
    const byId = empleados.find((e) => e.id === cliente.id_empleado);
    if (byId) return byId;
  }

  const cedCli = normCedula(cliente.cedula);
  if (cedCli) {
    const byCedula = empleados.find((e) => normCedula(e.cedula) === cedCli);
    if (byCedula) return byCedula;
  }

  const nomCli = normPersonText(cliente.nombre || cliente.nombre_completo);
  if (nomCli) {
    const byNombre = empleados.find((e) => normPersonText(e.nombre_completo) === nomCli);
    if (byNombre) return byNombre;
  }

  return null;
};

export const resolveEmployeeForClientSelection = (selectedValue, clientes = [], empleados = []) => {
  if (!selectedValue || selectedValue === 'MOSTRADOR') return null;

  const strVal = String(selectedValue);
  if (strVal.startsWith('EMP_')) {
    const empId = strVal.slice(4);
    return empleados.find((e) => e.id === empId) || null;
  }

  const cliObj = clientes.find((c) => c.id === selectedValue);
  if (!cliObj) return null;
  return findMatchingEmployeeForClient(cliObj, empleados);
};
