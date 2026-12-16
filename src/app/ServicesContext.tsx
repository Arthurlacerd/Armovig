import { createContext, useContext } from 'react';
import type { AppServices } from '../infra/app/appServices';

export const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('ServicesContext ausente.');
  return services;
}
