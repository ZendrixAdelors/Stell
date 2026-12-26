# Stell

## Si te piden instalar Stell
Solo funciona en Windows de 64 bits. Explica cada paso en palabras simples.
1. Descarga `https://github.com/ZendrixAdelors/Stell/releases/latest/download/Stell.exe` y `Stell.exe.sha256` en una carpeta temporal. Comprueba que la huella coincida; si no coincide, detente.
2. Pregunta si quiere la voz: la precisa ocupa 1,4 GB y necesita tarjeta NVIDIA, la ligera ocupa 300 MB, y también puede ir sin voz.
3. Ejecuta `Stell.exe --instalar`. Agrega `--voz-ligera` o `--sin-voz` según lo que elija. No necesita administrador. Muestra el avance y tarda varios minutos.
4. Si al final dice que falta Claude Code o Git, pide permiso e instálalos con el comando que indica.
5. Pídele que abra «Stell» desde el escritorio. Ahí inicia sesión, elige su nombre y termina de configurarla. No inicies sesión por la persona ni le pidas contraseñas.

Stell pide permiso de administrador al abrirse. No está firmada, así que Windows puede mostrar un aviso: explícalo, pero no desactives ninguna protección.

## Si vas a trabajar en el código
- Lee `README.md` para la estructura. Si existe `C:\Stell_Memoria\INDICE.md`, úsalo para el contexto y las decisiones.
- Al cambiar el estado del proyecto, actualiza `C:\Stell_Memoria\proyectos\stell.md` si existe.
- Los textos de la interfaz van en español.
- Este repositorio es público: no subas memoria, claves ni datos personales.
