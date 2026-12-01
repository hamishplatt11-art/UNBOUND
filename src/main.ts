import './ui/styles.css';
import { loadRapier } from './physics/PhysicsWorld';
import { Game } from './core/Game';
import { UI } from './ui/UI';

async function boot(): Promise<void> {
  const ui = new UI(document.getElementById('ui')!);
  try {
    ui.loading(0.03, 'Starting physics…');
    const R = await loadRapier();
    ui.loading(0.08, 'Building The Abyss…');
    const game = new Game(R, document.getElementById('app')!, ui);
    (window as unknown as { unbound: unknown }).unbound = game;
    await game.init();
  } catch (err) {
    console.error(err);
    ui.loadError(`Couldn't start UNBOUND.\n\n${(err as Error).message ?? err}`);
  }
}

void boot();
