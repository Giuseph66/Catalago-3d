import { cn } from '../../lib/utils';

export function Input({
  label,
  hint,
  error,
  className,
  id,
  endAdornment,
  ...props
}) {
  const inputId = id || `input-${Math.random().toString(36).substr(2, 9)}`;

  const field = (
    <input
      id={inputId}
      className={cn(
        'input-base',
        endAdornment && 'pr-12',
        error && 'border-danger focus:border-danger focus:ring-danger/20',
        className
      )}
      aria-invalid={error ? 'true' : 'false'}
      aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
      {...props}
    />
  );

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-sm font-medium mb-2"
          style={{ color: 'var(--text)' }}
        >
          {label}
          {props.required && <span className="text-danger ml-1">*</span>}
        </label>
      )}
      {endAdornment ? (
        <div className="relative">
          {field}
          <div className="absolute inset-y-0 right-0 flex items-center pr-2">{endAdornment}</div>
        </div>
      ) : (
        field
      )}
      {hint && !error && (
        <p id={`${inputId}-hint`} className="mt-1.5 text-sm" style={{ color: 'var(--muted)' }}>
          {hint}
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} className="mt-1.5 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

