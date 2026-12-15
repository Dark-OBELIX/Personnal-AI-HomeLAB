/*
 * Pilotage de la telecommande Yeelight (Remote Ctrl V0.3) par Arduino Uno.
 *
 * L'organe "potentiometre" est en fait un encodeur rotatif incremental
 * avec bouton poussoir (type EC11) :
 *   A, B  : contacts de quadrature, fermes vers C (commun = GND)
 *   C     : commun (pad sans lettre)
 *   D, E  : contact du bouton poussoir
 *
 * Le MCU de la telecommande (Telink TLSR8250, alim 3 V) tire A, B et SW
 * vers 3 V avec des pull-ups. Un contact "ferme" = ligne tiree a GND.
 * L'Arduino emule les contacts en DRAIN OUVERT :
 *   - contact ferme  -> broche en OUTPUT LOW
 *   - contact ouvert -> broche en INPUT (haute impedance, SANS pull-up)
 * Ainsi l'Arduino (5 V) n'envoie jamais de 5 V sur le MCU 3 V.
 *
 * Commandes (moniteur serie 115200 bauds, fin de ligne "Nouvelle ligne") :
 *   p          clic court (on/off)
 *   +N / -N    luminosite : N crans dans un sens ou l'autre (defaut 1)
 *   t+N / t-N  temperature de couleur : N crans bouton enfonce
 *   d MS       duree d'une phase de quadrature en ms (defaut 5)
 *   inv        inverse le sens de rotation
 *   m          bascule demi-sequence / sequence complete par cran
 *   w          reveil : la telecommande s'endort ; un front sur A seul (sans
 *              cran complet) la reveille sans changer la luminosite
 *   h          aide
 */

const uint8_t PIN_A  = 2;
const uint8_t PIN_B  = 3;
const uint8_t PIN_SW = 4;

uint16_t phaseMs  = 5;      // duree de chaque etat de quadrature
bool     inverted = false;  // inverse CW/CCW si le sens est faux

// --- Emulation drain ouvert ---------------------------------------------
void closeContact(uint8_t pin) {   // relie la ligne a GND
  digitalWrite(pin, LOW);          // PORT=0 avant de passer en sortie
  pinMode(pin, OUTPUT);
}
void openContact(uint8_t pin) {    // relache la ligne (Hi-Z)
  pinMode(pin, INPUT);             // PORT reste a 0 -> pas de pull-up 5 V
}

// --- Un cran d'encodeur ---------------------------------------------------
// L'encodeur d'origine ALTERNE : un cran sur deux A et B sont fermes sur C,
// un cran sur deux ils sont ouverts (15 impulsions / 30 crans).
// Un cran = une demi-sequence de quadrature :
//   depuis "ouvert" : sens 1 -> A ferme puis B ferme ; sens 2 -> B puis A
//   depuis "ferme"  : sens 1 -> A ouvert puis B ouvert ; sens 2 -> B puis A
// halfStepMode = false -> sequence complete par cran (encodeur 20/20).
bool halfStepMode = true;
bool linesClosed  = false;   // etat courant emule de A/B

void halfStep(bool cw) {
  if (inverted) cw = !cw;
  uint8_t first  = cw ? PIN_A : PIN_B;
  uint8_t second = cw ? PIN_B : PIN_A;
  if (!linesClosed) {
    closeContact(first);  delay(phaseMs);
    closeContact(second); delay(phaseMs);
  } else {
    openContact(first);   delay(phaseMs);
    openContact(second);  delay(phaseMs);
  }
  linesClosed = !linesClosed;
}

void oneDetent(bool cw) {
  halfStep(cw);
  if (!halfStepMode) halfStep(cw);
}

void rotate(int steps) {
  bool cw = steps > 0;
  for (int i = 0; i < abs(steps); i++) {
    oneDetent(cw);
    delay(phaseMs * 2);            // petite pause entre deux crans
  }
}

void click() {
  closeContact(PIN_SW); delay(80);
  openContact(PIN_SW);  delay(80);
}

// Reveil : un aller-retour de A seul (B ne bouge pas -> pas de cran compte),
// puis laisse le temps au MCU de se reveiller. A revient a son etat de repos.
void wake() {
  if (linesClosed) { openContact(PIN_A);  delay(20); closeContact(PIN_A); }
  else             { closeContact(PIN_A); delay(20); openContact(PIN_A);  }
  delay(300);
}

void rotatePressed(int steps) {
  closeContact(PIN_SW); delay(150);  // bouton enfonce avant de tourner
  rotate(steps);
  delay(100);
  openContact(PIN_SW);  delay(80);
}

// --- Interface serie --------------------------------------------------------
int parseSteps(const String &s) {     // "+3" -> 3, "-" -> -1, "" -> 1
  if (s.length() == 0) return 1;
  if (s == "+") return 1;
  if (s == "-") return -1;
  int n = s.toInt();
  return n == 0 ? 0 : n;
}

void help() {
  Serial.println(F("Commandes :"));
  Serial.println(F("  p          clic (on/off)"));
  Serial.println(F("  +N / -N    luminosite, N crans"));
  Serial.println(F("  t+N / t-N  temperature, N crans (bouton enfonce)"));
  Serial.println(F("  d MS       duree d'une phase (ms)"));
  Serial.println(F("  inv        inverse le sens"));
  Serial.println(F("  m          demi-sequence <-> sequence complete"));
  Serial.println(F("  w          reveil (sans clic ni cran)"));
  Serial.println(F("  h          aide"));
}

void setup() {
  openContact(PIN_A);
  openContact(PIN_B);
  openContact(PIN_SW);
  Serial.begin(115200);
  Serial.println(F("Yeelight remote bridge pret."));
  help();
}

void loop() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd.length() == 0) return;

  if (cmd == "p") {
    click();
    Serial.println(F("OK clic"));
  } else if (cmd == "w") {
    wake();
    Serial.println(F("OK reveil"));
  } else if (cmd == "h") {
    help();
  } else if (cmd == "inv") {
    inverted = !inverted;
    Serial.print(F("Sens inverse : ")); Serial.println(inverted ? "oui" : "non");
  } else if (cmd == "m") {
    halfStepMode = !halfStepMode;
    Serial.println(halfStepMode ? F("Mode : demi-sequence par cran")
                                : F("Mode : sequence complete par cran"));
  } else if (cmd.startsWith("d")) {
    int v = cmd.substring(1).toInt();
    if (v > 0 && v < 500) phaseMs = v;
    Serial.print(F("Phase = ")); Serial.print(phaseMs); Serial.println(F(" ms"));
  } else if (cmd.startsWith("t")) {
    int n = parseSteps(cmd.substring(1));
    rotatePressed(n);
    Serial.print(F("OK temperature ")); Serial.println(n);
  } else if (cmd[0] == '+' || cmd[0] == '-') {
    int n = parseSteps(cmd);
    rotate(n);
    Serial.print(F("OK luminosite ")); Serial.println(n);
  } else {
    Serial.print(F("Commande inconnue : ")); Serial.println(cmd);
  }
}
