export const formatPhoneNumber = (value: string): string => {
  if (!value) return '';
  
  // Remove all non-digit characters
  const digitsOnly = value.replace(/\D/g, '');
  
  // Apply mask (XX) 9XXXX-XXXX
  let maskedValue = '';
  if (digitsOnly.length > 0) {
    maskedValue = `(${digitsOnly.substring(0, 2)}`;
  }
  if (digitsOnly.length > 2) {
    maskedValue = `(${digitsOnly.substring(0, 2)}) ${digitsOnly.substring(2, 7)}`;
  }
  if (digitsOnly.length > 7) {
    maskedValue = `(${digitsOnly.substring(0, 2)}) ${digitsOnly.substring(2, 7)}-${digitsOnly.substring(7, 11)}`;
  }

  return maskedValue;
};

// "12345678909" → "123.456.789-09" (enquanto digita)
export const formatCpf = (value: string): string => {
  const d = value.replace(/\D/g, '').slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
};

// Confere os dígitos verificadores (a mesma regra do backend e do gateway)
export const isValidCpf = (value: string): boolean => {
  const cpf = value.replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
};
