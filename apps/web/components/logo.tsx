import { cn } from '@pentacrm/ui';

/** The company logo, always in its own color. It is tall, so give it a height. The outline keeps thin ends visible when small. */
export const Logo = ({ className, outline = 0 }: { className?: string; outline?: number }) => (
  <svg
    viewBox="0 0 488.97 1082.45"
    className={cn('w-auto overflow-visible fill-brand stroke-brand', className)}
    aria-hidden
    strokeWidth={outline}
    strokeLinejoin="round"
  >
    <path
      className="logo-left"
      d="M343.56,0c-90,54.98-144.98,170.58-150.38,247.57-3.73,42.1,0,89.93,34.78,119.25,32.99,25.67,91.65,43.87,132.06,25.67v4.61c-43.36,63.89-139.24,54.79-180.3,22.8-43.33-36.51-47.92-95.77-43.33-148.29C143.2,175.76,231.64,68.45,343.56,0"
    />
    <path
      className="logo-right"
      d="M299.76,439.91c81.59-49.8,131.4-154.7,136.37-224.51,3.36-38.31,0-81.56-31.56-108.18-29.99-23.3-83.23-39.95-119.82-23.3v-4.24c39.31-57.93,126.3-49.73,163.55-20.72,39.39,33.2,43.51,87.08,39.39,134.59-6.3,87.01-86.52,184.32-187.93,246.36"
    />
    <path className="logo-body" d="M0,648.18S610.73-30.45,325.65,1082.45c0,0,235.35-934.27-325.65-434.28" />
  </svg>
);
