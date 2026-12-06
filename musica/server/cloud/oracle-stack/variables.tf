# Le riempie Resource Manager (tenancy_ocid, region, compartment_ocid, current_user_ocid) e il link della Gestione di
# Atlante (segreto, mac). Le altre hanno un valore che va bene così.

variable "tenancy_ocid" {
  type = string
}

variable "region" {
  type = string
}

variable "compartment_ocid" {
  type    = string
  default = ""
}

variable "current_user_ocid" {
  type    = string
  default = ""
}

variable "segreto" {
  type        = string
  description = "Il segreto dell'abbinamento con il Mac: lo scrive il link della Gestione di Atlante"
  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{20,100}$", var.segreto))
    error_message = "Il segreto dell'abbinamento non è valido: apri di nuovo «Crea il server su Oracle» dalla Gestione di Atlante."
  }
}

variable "mac" {
  type        = string
  description = "L'indirizzo pubblico di Atlante sul Mac (Tailscale Funnel): lo scrive il link della Gestione di Atlante"
  validation {
    condition     = can(regex("^https://[a-z0-9.-]+(:[0-9]{1,5})?/$", var.mac))
    error_message = "L'indirizzo del Mac non è valido: apri di nuovo «Crea il server su Oracle» dalla Gestione di Atlante."
  }
}

variable "installa" {
  type        = string
  description = "Lo script che installa Atlante sulla macchina"
  default     = "https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/installa.sh"
  validation {
    condition     = can(regex("^https://[A-Za-z0-9./_-]+$", var.installa))
    error_message = "Indirizzo dello script non valido."
  }
}

variable "centro" {
  type        = number
  description = "Il centro dati della regione (1, 2 o 3): nelle regioni con più centri, se nel primo non ci sono macchine Arm libere"
  default     = 1
  validation {
    condition     = var.centro >= 1 && var.centro <= 3
    error_message = "Il centro dati è 1, 2 o 3."
  }
}
