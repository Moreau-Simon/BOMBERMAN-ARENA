import { parseClientMessage } from '@bomberman-arena/shared';
import { GameEngine } from '../GameEngine';
import { PlayerManager } from '../PlayerManager';

describe('Mode développeur (partie personnalisée)', () => {
  describe('parseClientMessage : options du CLIENT_JOIN', () => {
    const join = (payload: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'CLIENT_JOIN', payload }));

    it('conserve une carte et un personnage valides', () => {
      const msg = join({ playerName: 'Dev', isHost: true, dev: { theme: 'CAMPAGNE', character: 'FEMME' } });
      expect(msg).toEqual({
        type: 'CLIENT_JOIN',
        payload: { playerName: 'Dev', isHost: true, dev: { theme: 'CAMPAGNE', character: 'FEMME' } },
      });
    });

    it('ignore les valeurs inconnues sans rejeter le message', () => {
      const msg = join({ playerName: 'Dev', dev: { theme: 'MARS', character: 'ROBOT' } });
      expect(msg).toEqual({ type: 'CLIENT_JOIN', payload: { playerName: 'Dev', dev: {} } });
    });

    it("n'ajoute pas de champ dev quand il est absent", () => {
      const msg = join({ playerName: 'Alice' });
      expect(msg && 'dev' in (msg as { payload: object }).payload).toBe(false);
    });
  });

  describe('PlayerManager', () => {
    it('attribue le personnage demandé', () => {
      const pm = new PlayerManager();
      expect(pm.addPlayer('A', false, 'HOMME')?.character).toBe('HOMME');
      expect(pm.addPlayer('B', false, 'FEMME')?.character).toBe('FEMME');
    });

    it('tire un personnage valide quand aucun n\'est demandé', () => {
      const pm = new PlayerManager();
      expect(['HOMME', 'FEMME']).toContain(pm.addPlayer('A')?.character);
    });
  });

  describe('GameEngine', () => {
    it('lance la carte imposée à chaque manche', () => {
      for (const theme of ['CAMPAGNE', 'URBAN'] as const) {
        const engine = new GameEngine();
        engine.addPlayer('Dev', true);
        engine.setForcedTheme(theme);
        engine.start();
        expect(engine.getState().theme).toBe(theme);
        engine.stop();
      }
    });
  });
});
