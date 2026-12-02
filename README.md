# Lumen — Mobile Render Studio

Moteur de rendu 3D photoréaliste mobile-first inspiré de Godot, encapsulable en APK Android natif via Capacitor.

## Architecture
- **Renderer 3D (WebGL2 / Three.js)** : Pipeline HDR 16 bits, tonemapping ACES Filmic, bloom sélectif, SSAO/GTAO, ombres douces PCF jusqu'à 4096x4096.
- **Résolution 4K Ultra & Anti-aliasing** : Super-sampling, MSAA 4x, SMAA, FXAA.
- **Sols PBR réalistes** : Shader d'asphalte et béton avec simulation d'eau, flaques réfléchissantes et poussière.
- **Contrôles tactiles mobile-first** : Orbite 1-2 doigts, zoom pincement, gizmos 3D (déplacement, rotation, échelle), mode jeu TPS avec joystick virtuel.
- **Gestion mémoire Android** : Profils 500 Mo, 750 Mo et 1 Go avec monitoring VRAM en temps réel et alertes de budget.
- **Copilote IA** : Coach pas à pas et Directeur Artistique avec auto-apply via Lovable AI Gateway.
- **Packaging APK** : Capacitor + GitHub Actions workflow...
