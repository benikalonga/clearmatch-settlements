import { settlementCommands } from '../domain/settlement';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...settlementCommands,
};
