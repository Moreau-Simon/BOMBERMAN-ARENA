/**
 * @module protocol
 * @description Protocole de communication WebSocket entre le client et le serveur.
 * Chaque message est typé via un discriminant `type` pour un parsing sûr.
 *
 * Architecture : Serveur Autoritaire
 * - Le client envoie des INTENTIONS (ClientMessage)
 * - Le serveur VALIDE, CALCULE et renvoie l'ÉTAT (ServerMessage)
 */

import { CharacterGender, Direction, GameState } from './types';
import { MapTheme } from './constants';

// ─── Messages envoyés par le CLIENT au serveur ────────────────────────

/** Le joueur appuie ou relâche une touche de direction. */
export interface ClientInputMessage {
  type: 'CLIENT_INPUT';
  payload: {
    direction: Direction;
    state: boolean; // true = KeyDown, false = KeyUp
  };
}

/** Le joueur souhaite poser une bombe. */
export interface ClientPlaceBombMessage {
  type: 'CLIENT_PLACE_BOMB';
}

/**
 * Options du mode développeur (partie personnalisée).
 * - `theme` : carte imposée pour la prochaine manche (ignoré si le joueur n'est pas l'hôte)
 * - `character` : personnage incarné (sinon tiré au hasard)
 */
export interface DevOptions {
  theme?: MapTheme;
  character?: CharacterGender;
}

/** Le joueur rejoint la partie. */
export interface ClientJoinMessage {
  type: 'CLIENT_JOIN';
  payload: { playerName: string; isHost?: boolean; dev?: DevOptions };
}

/** Le joueur est prêt à jouer. */
export interface ClientReadyMessage {
  type: 'CLIENT_READY';
}

/** Union de tous les messages client possibles. */
export type ClientMessage =
  | ClientInputMessage
  | ClientPlaceBombMessage
  | ClientJoinMessage
  | ClientReadyMessage;

// ─── Messages envoyés par le SERVEUR aux clients ──────────────────────

/** Mise à jour complète de l'état du jeu (envoyé à chaque tick). */
export interface ServerStateUpdateMessage {
  type: 'SERVER_STATE_UPDATE';
  payload: GameState;
}

/** Confirmation de connexion avec l'ID assigné au joueur. */
export interface ServerWelcomeMessage {
  type: 'SERVER_WELCOME';
  payload: { playerId: string; playerName: string };
}

/** Notification d'erreur. */
export interface ServerErrorMessage {
  type: 'SERVER_ERROR';
  payload: { message: string };
}

/** Un joueur a rejoint la partie. */
export interface ServerPlayerJoinedMessage {
  type: 'SERVER_PLAYER_JOINED';
  payload: { playerId: string; playerName: string };
}

/** La partie commence. */
export interface ServerGameStartMessage {
  type: 'SERVER_GAME_START';
  payload: { theme: MapTheme };
}

/** Union de tous les messages serveur possibles. */
export type ServerMessage =
  | ServerStateUpdateMessage
  | ServerWelcomeMessage
  | ServerErrorMessage
  | ServerPlayerJoinedMessage
  | ServerGameStartMessage;
