# G5 — Spanish Review Packet (Parent Portal pilot)

**Release content:** PR #155 only (head `a16b058`). 219 keys English/Spanish, plus the signing-reminder email.
**Status:** PACKET PREPARED. G5 stays **OPEN** until a qualified bilingual reviewer completes this packet and the owner records the sign-off.
**Scope:** Parent/Family Portal only. Staff screens stay English. Spanish text is a developer draft; nothing here has been reviewed by a qualified translator.

## Reviewer instructions

1. Audience: parents and family representatives in Southern California, many Spanish-first. Use formal **usted**, plain everyday words, no regional slang.
2. Judge **meaning first**, then tone, then grammar/spelling (accents, ñ, ¿ ?, ¡ !).
3. For each row mark **OK** or **CHANGE** and write the replacement in the last column.
4. Rows marked **HIGH RISK** (signing, confirmation, attestation, privacy) must keep exactly the same meaning as the English. If a faithful Spanish version is impossible, write the problem. Do not soften or strengthen what the person is agreeing to.
5. Do not change `{placeholders}` (e.g. `{n}`, `{name}`) or their position meaning; they are filled in by the system.
6. This is a language review, not legal advice. Whether the wording is legally sufficient for a signature is a separate question for the agency's counsel/compliance (flagged in section 2 below).
7. Names and codes are never translated. Signed evidence is never altered by translation: the signed record keeps what the person saw and signed.

**Reviewer name / qualification / date:** ______________________________

## Section 2 — Open question for the owner (not for the translator)

Signature and consent text shown in Spanish is the same legal act as in English. Before pilot, the owner decides whether the agency's counsel or compliance lead must approve the *English* attestation as well, and that Spanish is a faithful rendering. UNKNOWN today: whether such approval exists.

## Section 3 — The signing-reminder email (also sent in Spanish when the parent's language is Spanish)

| Part | English | Spanish | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|
| Subject (1 visit) | A visit is waiting for your signature | Una visita espera su firma | | |
| Subject (n visits) | {n} visits are waiting for your signature | {n} visitas esperan su firma | | |
| Body (1) | A visit is waiting for your review and signature. | Una visita espera su revisión y firma. | | |
| Body (n) | {n} visits are waiting for your review and signature. | {n} visitas esperan su revisión y firma. | | |
| Button | Sign in to review | Inicie sesión para revisar | | |
| Footer | You receive this because your agency authorised you to sign completed visits. | Recibe este mensaje porque su agencia lo autorizó a firmar visitas completadas. | | |

Note for the reviewer: the email contains no client name, no visit details, only a count (privacy by design).

## Section 4 — Screen text


### A. Signing (HIGH RISK: legal-style attestation wording)

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `sign.title` | Review & sign | Revisar y firmar | HIGH RISK | | |
| `sign.client` | Client | Cliente | HIGH RISK | | |
| `sign.caregiver` | Caregiver | Cuidador(a) | HIGH RISK | | |
| `sign.service` | Service | Servicio | HIGH RISK | | |
| `sign.date` | Date | Fecha | HIGH RISK | | |
| `sign.timeInOut` | Time in / out | Hora de entrada / salida | HIGH RISK | | |
| `sign.totalHours` | Total hours | Total de horas | HIGH RISK | | |
| `sign.timesNote` | These times were recorded by the system and cannot be changed here. If something is wrong, report a problem. | El sistema registró estos horarios y no se pueden cambiar aquí. Si algo está mal, reporte un problema. | HIGH RISK | | |
| `sign.yourAnswer` | Your answer | Su respuesta | HIGH RISK | | |
| `sign.confirm` | Confirm & Sign | Confirmar y firmar | HIGH RISK | | |
| `sign.report` | Report a Problem | Reportar un problema | HIGH RISK | | |
| `sign.fullName` | Your full name | Su nombre completo | HIGH RISK | | |
| `sign.signingAs` | Signing as | Firmando como | HIGH RISK | | |
| `sign.howSign` | How you sign | Cómo firma | HIGH RISK | | |
| `sign.draw` | Draw signature | Dibujar la firma | HIGH RISK | | |
| `sign.typed` | Type my name | Escribir mi nombre | HIGH RISK | | |
| `sign.typedNote` | Your typed full name above is your confirmation. | Su nombre completo escrito arriba es su confirmación. | HIGH RISK | | |
| `sign.signature` | Your signature | Su firma | HIGH RISK | | |
| `sign.whatWrong` | What is wrong? | ¿Qué está mal? | HIGH RISK | | |
| `sign.whatWrongHint` | For example: the caregiver left earlier | Por ejemplo: el cuidador se fue antes | HIGH RISK | | |
| `sign.sendReport` | Send report | Enviar reporte | HIGH RISK | | |
| `sign.sending` | Sending… | Enviando… | HIGH RISK | | |
| `sign.back` | Back to visit history | Volver al historial de visitas | HIGH RISK | | |
| `sign.unavailable` | This visit is not available to sign. It may already have been answered. | Esta visita no está disponible para firmar. Es posible que ya se haya respondido. | HIGH RISK | | |
| `sign.thanksConfirmed` | Thank you. Your confirmation was recorded. | Gracias. Su confirmación quedó registrada. | HIGH RISK | | |
| `sign.thanksReported` | Thank you. Your report was sent to the agency. | Gracias. Su reporte fue enviado a la agencia. | HIGH RISK | | |
| `sign.afterNote` | The agency reviews every answer. Your answer does not change the recorded hours. | La agencia revisa cada respuesta. Su respuesta no cambia las horas registradas. | HIGH RISK | | |
| `sign.errChoose` | Choose Confirm & Sign or Report a Problem. | Elija Confirmar y firmar o Reportar un problema. | HIGH RISK | | |
| `sign.errName` | Enter your full name. | Escriba su nombre completo. | HIGH RISK | | |
| `sign.errSign` | Sign in the box. | Firme en el recuadro. | HIGH RISK | | |
| `sign.errTick` | Tick the box to confirm the visit took place as shown. | Marque la casilla para confirmar que la visita ocurrió como se muestra. | HIGH RISK | | |
| `sign.errDescribe` | Describe what is wrong with this visit. | Describa qué está mal con esta visita. | HIGH RISK | | |
| `sign.errChanged` | This visit changed or was already answered. Go back and open it again. | Esta visita cambió o ya fue respondida. Regrese y ábrala de nuevo. | HIGH RISK | | |
| `sign.errSave` | Your answer was not saved. Check your connection and try again. | Su respuesta no se guardó. Revise su conexión e intente de nuevo. | HIGH RISK | | |

### B. Visit review and confirmation (HIGH RISK: confirmation wording)

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `cv.title` | Confirm a visit | Confirmar una visita | HIGH RISK | | |
| `cv.footer` | Visit confirmation · Powered by Ogevia | Confirmación de visita · Con tecnología de Ogevia | HIGH RISK | | |
| `cv.footerShort` | Visit confirmation | Confirmación de visita | HIGH RISK | | |
| `cv.incomplete` | This link is not complete. Open the full link you were sent, or ask the agency for a new one. | Este enlace está incompleto. Abra el enlace completo que le enviaron, o pida uno nuevo a la agencia. | HIGH RISK | | |
| `cv.errCode` | Enter the 6-digit code the agency gave you by phone. | Ingrese el código de 6 dígitos que la agencia le dio por teléfono. | HIGH RISK | | |
| `cv.errCheck` | The code could not be checked. Try again. | No se pudo verificar el código. Intente de nuevo. | HIGH RISK | | |
| `cv.errName` | Enter your full name. | Ingrese su nombre completo. | HIGH RISK | | |
| `cv.errSign` | Sign in the box with your finger. | Firme en el recuadro con el dedo. | HIGH RISK | | |
| `cv.thanksConfirm` | Thank you. Your confirmation was sent. | Gracias. Su confirmación fue enviada. | HIGH RISK | | |
| `cv.thanksReport` | Thank you. Your report was sent. | Gracias. Su reporte fue enviado. | HIGH RISK | | |
| `cv.thanksNote` | The agency will review it. You can close this page. This link no longer works. | La agencia lo revisará. Puede cerrar esta página. Este enlace ya no funciona. | HIGH RISK | | |
| `cv.codeIntro` | The agency gave you a 6-digit code by phone. Enter it to see the visit. | La agencia le dio un código de 6 dígitos por teléfono. Ingréselo para ver la visita. | HIGH RISK | | |
| `cv.code` | Code | Código | HIGH RISK | | |
| `cv.continue` | Continue | Continuar | HIGH RISK | | |
| `cv.codeHelp` | Did not get a code, or it does not work? Call the agency. Never share the code with anyone else. | ¿No recibió un código, o no funciona? Llame a la agencia. Nunca comparta el código con nadie más. | HIGH RISK | | |
| `cv.check` | Please check this visit | Por favor revise esta visita | HIGH RISK | | |
| `cv.service` | Service | Servicio | HIGH RISK | | |
| `cv.date` | Date | Fecha | HIGH RISK | | |
| `cv.time` | Time | Hora | HIGH RISK | | |
| `cv.length` | Length | Duración | HIGH RISK | | |
| `cv.caregiver` | Caregiver | Cuidador | HIGH RISK | | |
| `cv.question` | Did this visit happen as shown? | ¿Esta visita ocurrió como se muestra? | HIGH RISK | | |
| `cv.yes` | Yes, it happened as shown | Sí, ocurrió como se muestra | HIGH RISK | | |
| `cv.no` | No, something is wrong | No, algo está mal | HIGH RISK | | |
| `cv.fullName` | Your full name | Su nombre completo | HIGH RISK | | |
| `cv.signFinger` | Sign with finger | Firmar con el dedo | HIGH RISK | | |
| `cv.typeName` | Type my name instead | Escribir mi nombre en su lugar | HIGH RISK | | |
| `cv.signature` | Your signature | Su firma | HIGH RISK | | |
| `cv.typedNote` | Your typed full name above is your confirmation. | Su nombre completo escrito arriba es su confirmación. | HIGH RISK | | |
| `cv.attest` | I confirm that {who} provided {service} on {date} from {times}. | Confirmo que {who} brindó {service} el {date}, de {times}. | HIGH RISK | | |
| `cv.whatWrong` | What is wrong? | ¿Qué está mal? | HIGH RISK | | |
| `cv.example` | For example: the caregiver left at 3:00 PM | Por ejemplo: el cuidador se fue a las 3:00 p. m. | HIGH RISK | | |
| `cv.sendConfirm` | Send confirmation | Enviar confirmación | HIGH RISK | | |
| `cv.sendReport` | Send report | Enviar reporte | HIGH RISK | | |

### C. Notifications

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `notifications.title` | Notifications | Notificaciones |  | | |
| `notifications.markRead` | Mark all as read | Marcar todo como leído |  | | |
| `notifications.none` | No notifications. | No hay notificaciones. |  | | |
| `notifications.new` | New | Nueva |  | | |
| `notifications.on` | {service} on {when}  | {service} el {when}  |  | | |
| `notifications.reason` | Reason: {reason} | Motivo: {reason} |  | | |
| `notifications.reviewing` | was received. The agency is reviewing it. | fue recibida. La agencia la está revisando. |  | | |
| `notifications.finding` | was accepted. The agency is finding a caregiver; it is not scheduled yet. | fue aceptada. La agencia está buscando un cuidador; todavía no está programada. |  | | |
| `notifications.confirmed` | is confirmed. A caregiver is assigned. | está confirmada. Se asignó un cuidador. | HIGH RISK | | |
| `notifications.declined` | was declined. | fue rechazada. | HIGH RISK | | |
| `notifications.cancelled` | was cancelled. | fue cancelada. |  | | |
| `notifications.closed` | could not be fulfilled. | no se pudo cumplir. |  | | |
| `notifications.note` | Notifications appear here. If you are authorised to sign visits, the agency may also email you a reminder that contains no client details. | Las notificaciones aparecen aquí. Si está autorizado(a) para firmar visitas, la agencia también puede enviarle un recordatorio por correo que no incluye datos del cliente. | HIGH RISK | | |

### D. Request care

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `request.title` | Request care | Solicitar cuidado |  | | |
| `request.service` | Service | Servicio |  | | |
| `request.choose` | Choose a service | Elija un servicio |  | | |
| `request.start` | Start | Inicio |  | | |
| `request.end` | End | Fin |  | | |
| `request.lengthHint` | Requests are 3 to {hours} hours long. | Las solicitudes duran de 3 a {hours} horas. |  | | |
| `request.tooLong` | The longest request is {hours} hours. | La solicitud más larga es de {hours} horas. |  | | |
| `request.overlapVisit` | That time overlaps a visit already scheduled. Choose a different time. | Ese horario coincide con una visita ya programada. Elija otro horario. |  | | |
| `request.overlapDuplicate` | This request has already been submitted. | Esta solicitud ya fue enviada. |  | | |
| `request.overlapRequest` | That time overlaps another request that is still waiting. You can still submit; the office will review both so you are not booked twice. | Ese horario coincide con otra solicitud que sigue en espera. Puede enviarla de todos modos; la oficina revisará ambas para que no se le programe dos veces. |  | | |
| `request.note` | Note for the office (optional) | Nota para la oficina (opcional) |  | | |
| `request.submit` | Submit request | Enviar solicitud |  | | |
| `request.submitting` | Submitting… | Enviando… |  | | |
| `request.failed` | Not submitted. Check your connection and try again; it will not be sent twice. | No se envió. Revise su conexión e intente de nuevo; no se enviará dos veces. |  | | |
| `request.done` | Submitted. The agency has your request. You will see it move below. | Enviada. La agencia recibió su solicitud. La verá avanzar más abajo. |  | | |
| `request.yours` | Your requests | Sus solicitudes |  | | |
| `request.none` | No requests yet. | Todavía no hay solicitudes. |  | | |
| `request.cancel` | Cancel request | Cancelar solicitud |  | | |
| `request.cancelConfirm` | Cancel this request? | ¿Cancelar esta solicitud? |  | | |
| `request.cancelFailed` | Not cancelled. Try again. | No se canceló. Intente de nuevo. |  | | |
| `request.progress` | Progress | Avance |  | | |
| `request.step.submitted` | Submitted | Enviada |  | | |
| `request.step.review` | Under review | En revisión |  | | |
| `request.step.finding` | Finding a caregiver | Buscando cuidador |  | | |
| `request.step.confirmed` | Confirmed | Confirmada |  | | |
| `request.label.declined` | Declined | Rechazada | HIGH RISK | | |
| `request.label.cancelled` | Cancelled | Cancelada |  | | |
| `request.label.confirmed` | Confirmed | Confirmada |  | | |
| `request.label.unable` | Unable to fulfil | No se pudo cumplir |  | | |
| `request.label.closed` | Closed | Cerrada |  | | |
| `request.label.finding` | Finding a caregiver | Buscando cuidador |  | | |
| `request.label.reviewing` | Under review | En revisión |  | | |
| `request.detail.declined` | The agency could not accept this request. | La agencia no pudo aceptar esta solicitud. |  | | |
| `request.detail.cancelled` | This request was cancelled. | Esta solicitud fue cancelada. |  | | |
| `request.detail.confirmed` | A caregiver is assigned to this visit. | Se asignó un cuidador a esta visita. | HIGH RISK | | |
| `request.detail.unable` | The agency was unable to fulfil this request. Contact the agency if you have questions. | La agencia no pudo cumplir esta solicitud. Comuníquese con la agencia si tiene preguntas. |  | | |
| `request.detail.closed` | This request is closed. Contact the agency if you have questions. | Esta solicitud está cerrada. Comuníquese con la agencia si tiene preguntas. |  | | |
| `request.detail.finding` | The agency accepted your request and is finding a caregiver. It is not scheduled yet. | La agencia aceptó su solicitud y está buscando un cuidador. Todavía no está programada. |  | | |
| `request.detail.reviewing` | The agency has your request and is reviewing it. | La agencia tiene su solicitud y la está revisando. |  | | |
| `request.caregiverSuffix` |  Caregiver: {name}. |  Cuidador(a): {name}. |  | | |

### E. Family access and privacy

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `access.title` | My access | Mi acceso |  | | |
| `access.signedInAs` | Signed in as | Sesión iniciada como | HIGH RISK | | |
| `access.youCanSee` | You can see | Usted puede ver |  | | |
| `access.viewing` |  (viewing) |  (viendo) |  | | |
| `access.youAre` |  · You are: {relationship} |  · Usted es: {relationship} |  | | |
| `access.hoursShown` |  · hours shown |  · se muestran las horas |  | | |
| `access.maySign` |  · you may sign completed visits |  · puede firmar visitas completadas | HIGH RISK | | |
| `access.note` | The agency decides who can see what. To add, change or remove access, contact the agency. | La agencia decide quién puede ver qué. Para agregar, cambiar o quitar un acceso, comuníquese con la agencia. |  | | |

### F. Relationship labels

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `rel.client_self` | Client (self) | Cliente (la misma persona) |  | | |
| `rel.mother` | Mother | Madre |  | | |
| `rel.father` | Father | Padre |  | | |
| `rel.legal_guardian` | Legal guardian | Tutor(a) legal |  | | |
| `rel.authorised_representative` | Authorised representative | Representante autorizado(a) |  | | |
| `rel.otherKind` | Other | Otro |  | | |
| `rel.otherWith` | Other: {text} | Otro: {text} |  | | |
| `rel.notSet` | Not set | Sin definir |  | | |

### G. Hours and visit totals

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `hours.remainingOf` | {remaining} remaining of {total} | Quedan {remaining} de {total} |  | | |
| `hours.authorised` | Authorised | Autorizadas |  | | |
| `hours.scheduled` | Scheduled / reserved | Programadas / reservadas |  | | |
| `hours.used` | Used | Usadas |  | | |
| `hours.remaining` | Remaining | Restantes |  | | |
| `hours.note` | Scheduled / reserved includes booked visits and visits still waiting to be confirmed. Hours only; this is not a billing statement. | Programadas / reservadas incluye las visitas agendadas y las que aún esperan confirmación. Solo horas; esto no es un estado de cuenta. |  | | |

### H. Visits list

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `visits.title` | Visit history | Historial de visitas |  | | |
| `visits.filterLabel` | Show | Mostrar |  | | |
| `visits.all` | All visits | Todas las visitas |  | | |
| `visits.needs` | Needs signature | Falta firma | HIGH RISK | | |
| `visits.signed` | Signed | Firmadas | HIGH RISK | | |
| `visits.none` | No visits yet. | Todavía no hay visitas. |  | | |
| `visits.noneFiltered` | Nothing to show here. | No hay nada que mostrar aquí. |  | | |
| `visits.confirmed` | Confirmed | Confirmada |  | | |
| `visits.underReview` | Under review by the office | En revisión por la oficina |  | | |
| `visits.awaitingConfirmation` | Waiting for confirmation | Esperando confirmación |  | | |
| `visits.inProgress` | In progress | En curso |  | | |
| `visits.reviewSign` | Review & Sign | Revisar y firmar | HIGH RISK | | |
| `visits.reported` | You reported a problem. The agency is reviewing it. | Usted reportó un problema. La agencia lo está revisando. |  | | |
| `visits.linkNote` | The agency sends a secure signing link to confirm or question this visit. Visit times are recorded by the system and cannot be edited here. | La agencia envía un enlace seguro para firmar y confirmar o cuestionar esta visita. Los horarios de la visita los registra el sistema y no se pueden editar aquí. | HIGH RISK | | |

### I. Home

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `home.nextVisit` | Next visit | Próxima visita |  | | |
| `home.noVisits` | No visits are scheduled yet. | Todavía no hay visitas programadas. |  | | |
| `home.noCaregiver` | A caregiver has not been confirmed yet. | Todavía no se ha confirmado un cuidador. |  | | |
| `home.caregiver` | Caregiver: {name} | Cuidador(a): {name} |  | | |
| `home.hours` | Care & authorisation (this month) | Cuidado y autorización (este mes) |  | | |
| `home.pending` | Pending requests | Solicitudes pendientes |  | | |
| `home.pendingCount.one` | {n} request waiting for the agency. | {n} solicitud esperando a la agencia. |  | | |
| `home.pendingCount.other` | {n} requests waiting for the agency. | {n} solicitudes esperando a la agencia. |  | | |
| `home.nothingWaiting` | Nothing is waiting. | No hay nada pendiente. |  | | |
| `home.quickRequest` | Request care | Solicitar cuidado |  | | |
| `home.quickSchedule` | View schedule | Ver horario |  | | |
| `home.quickVisits` | Visit history | Historial de visitas |  | | |
| `home.quickNotifications` | Notifications | Notificaciones |  | | |

### J. Schedule

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `schedule.title` | Schedule | Horario |  | | |
| `schedule.upcoming` | Upcoming | Próximas |  | | |
| `schedule.past` | Past | Pasadas |  | | |
| `schedule.cancelled` | Cancelled | Canceladas |  | | |
| `schedule.empty` | Nothing to show here. | No hay nada que mostrar aquí. |  | | |
| `schedule.noCaregiver` | No caregiver confirmed | Sin cuidador confirmado |  | | |
| `schedule.completed` | Completed | Completada |  | | |
| `schedule.awaitingConfirmation` | Awaiting confirmation | Esperando confirmación |  | | |
| `schedule.ended` | Ended | Terminada |  | | |

### K. Navigation

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `nav.family` | Family portal | Portal familiar |  | | |
| `nav.home` | Home | Inicio |  | | |
| `nav.schedule` | Schedule | Horario |  | | |
| `nav.request` | Request Care | Solicitar cuidado |  | | |
| `nav.visits` | Visit History | Historial de visitas |  | | |
| `nav.notifications` | Notifications | Notificaciones |  | | |
| `nav.access` | My Access | Mi acceso |  | | |
| `nav.help` | Help / Contact | Ayuda / Contacto |  | | |
| `nav.profile` | Profile | Perfil |  | | |
| `nav.more` | More | Más |  | | |
| `nav.unread` | {n} unread | {n} sin leer |  | | |

### L. Help

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `help.title` | Help / Contact | Ayuda / Contacto |  | | |
| `help.phone` | Phone: | Teléfono: |  | | |
| `help.email` | Email: | Correo electrónico: |  | | |
| `help.none` | Your agency has not added contact details here yet. Please use the phone number or email they gave you. | Su agencia aún no ha agregado datos de contacto aquí. Use el número de teléfono o el correo que le dieron. |  | | |
| `help.note` | For changes to a visit, use Request Care or call the agency. This page does not send messages. | Para cambios en una visita, use Solicitar cuidado o llame a la agencia. Esta página no envía mensajes. |  | | |

### M. Profile

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `profile.title` | Profile | Perfil |  | | |
| `profile.language` | Language | Idioma |  | | |
| `profile.languageNote` | Your choice is saved to your account and follows you to any device. Names, notes and signed records are never translated. | Su elección se guarda en su cuenta y le acompaña en cualquier dispositivo. Los nombres, las notas y los registros firmados nunca se traducen. | HIGH RISK | | |

### N. Sticker (NFC) screens

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `sticker.opening` | Opening… | Abriendo… |  | | |
| `sticker.deniedTitle` | Access not available | Acceso no disponible |  | | |
| `sticker.deniedBody` | This sticker cannot be used with your sign-in. If you think this is a mistake, contact the agency. | Esta etiqueta no se puede usar con su inicio de sesión. Si cree que es un error, comuníquese con la agencia. | HIGH RISK | | |
| `sticker.goPortal` | Go to my portal | Ir a mi portal |  | | |

### O. Status chips

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `chip.cancelled` | Cancelled | Cancelada |  | | |
| `chip.confirmed` | Confirmed | Confirmada |  | | |
| `chip.awaiting` | Awaiting caregiver | Esperando cuidador |  | | |

### P. Area labels

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `area.welcome` | Welcome, {name} | Bienvenido(a), {name} |  | | |
| `area.help` | Help | Ayuda |  | | |
| `area.viewing` | Viewing: | Viendo: |  | | |
| `area.client` | Client | Cliente |  | | |

### Q. Language chooser

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `chooser.none` | You do not have access to any client right now. Contact the agency. | En este momento no tiene acceso a ningún cliente. Comuníquese con la agencia. |  | | |
| `chooser.whose` | Whose care would you like to see? | ¿De quién desea ver el cuidado? |  | | |

### R. Alerts

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `alert.awaiting.one` | {n} Visit Awaiting Your Signature | {n} visita espera su firma | HIGH RISK | | |
| `alert.awaiting.other` | {n} Visits Awaiting Your Signature | {n} visitas esperan su firma | HIGH RISK | | |

### S. Language

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `lang.label` | Language | Idioma |  | | |

### T. Common

| Key | English | Spanish | Flag | OK / CHANGE | Reviewer replacement |
|---|---|---|---|---|---|
| `common.loading` | Loading… | Cargando… |  | | |
| `common.tryAgain` | Try again | Intentar de nuevo |  | | |
| `common.signOut` | Sign out | Cerrar sesión | HIGH RISK | | |
| `common.cancel` | Cancel | Cancelar |  | | |
| `common.couldNotLoad` | We could not load this. | No pudimos cargar esta información. |  | | |

## Sign-off

I reviewed every row above. Rows marked CHANGE contain my replacement text. Reviewer signature/date: ______________________

Owner records the result in `docs/ux/REQUIREMENTS-TRACKER.md`; the approved replacements are applied in a follow-up change (not in PR #155 unless the owner decides to amend it).
