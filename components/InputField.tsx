import React, { useState } from 'react';
import EyeIcon from './icons/EyeIcon';
import EyeOffIcon from './icons/EyeOffIcon';

interface InputFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  id: string;
}

// Campo com rótulo flutuante (o rótulo sobe quando o campo tem foco ou valor)
const InputField: React.FC<InputFieldProps> = ({ label, id, type = 'text', ...props }) => {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const isPasswordField = type === 'password';

  return (
    <div className="relative">
      <input
        id={id}
        type={isPasswordField ? (isPasswordVisible ? 'text' : 'password') : type}
        className="block w-full px-3 pt-5 pb-2 bg-white border border-gray-300 rounded-xl text-gray-900 placeholder-transparent focus:outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 transition-colors duration-200 peer"
        placeholder=" "
        {...props}
      />
      <label
        htmlFor={id}
        className="absolute left-3 top-1.5 text-xs text-gray-500 transition-all duration-200 pointer-events-none peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:text-base peer-focus:top-1.5 peer-focus:translate-y-0 peer-focus:text-xs peer-focus:text-emerald-600"
      >
        {label}
      </label>
      {isPasswordField && (
        <button
          type="button"
          onClick={() => setIsPasswordVisible((prev) => !prev)}
          className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-700"
          aria-label={isPasswordVisible ? 'Ocultar senha' : 'Mostrar senha'}
        >
          {isPasswordVisible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      )}
    </div>
  );
};

export default InputField;
