# Atlante nel cloud: la macchina gratuita di Oracle Cloud («Always Free»), creata da Resource Manager con un tocco.
# Il tasto «Crea il server su Oracle» nella Gestione di Atlante apre la creazione di questo stack con il segreto
# dell'abbinamento e l'indirizzo pubblico del Mac già scritti (zipUrlVariables): su Oracle si spunta l'accettazione dei
# termini e si tocca Avanti, Avanti, Crea. Solo risorse gratuite per sempre, nella regione di casa: una rete e una
# macchina Arm (2 processori, 12 GB di memoria) con un disco da 200 GB. Al primo avvio la macchina installa Atlante
# (installa.sh --automatico) e manda al Mac il link per entrare nella rete Tailscale: la Gestione lo mostra.
# I file di questa cartella vanno in ../oracle-stack.zip (lo controlla TestCloudStack in test_extra.py).

terraform {
  required_version = ">= 1.2.0"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 7.28.0"
    }
  }
}

provider "oci" {
  region = var.region
  # Se in quel momento Oracle non ha macchine Arm libere («Out of host capacity», un errore 500) si riprova da soli
  # per 3 ore, senza limite di tentativi (max_attempts 0 in retries.json)
  retry_duration_seconds = 10800
  retries_config_file    = "${path.module}/retries.json"
}

locals {
  compartimento = var.compartment_ocid != "" ? var.compartment_ocid : var.tenancy_ocid
}

data "oci_identity_availability_domains" "centri" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id           = var.tenancy_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

resource "oci_core_vcn" "rete" {
  compartment_id = local.compartimento
  cidr_blocks    = ["10.0.0.0/16"]
  display_name   = "atlante-rete"
  dns_label      = "atlante"
}

resource "oci_core_internet_gateway" "internet" {
  compartment_id = local.compartimento
  vcn_id         = oci_core_vcn.rete.id
  enabled        = true
  display_name   = "atlante-internet"
}

resource "oci_core_default_route_table" "strade" {
  manage_default_resource_id = oci_core_vcn.rete.default_route_table_id
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.internet.id
  }
}

# Da fuori nessuna porta aperta, tranne quella di Tailscale per i collegamenti diretti (UDP 41641): la macchina si
# raggiunge solo dalla rete Tailscale di Samuele e, da Internet, solo attraverso Tailscale Funnel
resource "oci_core_default_security_list" "regole" {
  manage_default_resource_id = oci_core_vcn.rete.default_security_list_id
  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }
  ingress_security_rules {
    protocol = "17"
    source   = "0.0.0.0/0"
    udp_options {
      min = 41641
      max = 41641
    }
  }
  ingress_security_rules {
    protocol = "1" # ICMP «frammentazione necessaria»: senza, i pacchetti grandi si perdono
    source   = "0.0.0.0/0"
    icmp_options {
      type = 3
      code = 4
    }
  }
}

resource "oci_core_subnet" "sottorete" {
  compartment_id    = local.compartimento
  vcn_id            = oci_core_vcn.rete.id
  cidr_block        = "10.0.0.0/24"
  display_name      = "atlante-sottorete"
  dns_label         = "pubblica"
  route_table_id    = oci_core_vcn.rete.default_route_table_id
  security_list_ids = [oci_core_vcn.rete.default_security_list_id]
  depends_on        = [oci_core_default_route_table.strade, oci_core_default_security_list.regole]
}

resource "oci_core_instance" "atlante" {
  availability_domain = data.oci_identity_availability_domains.centri.availability_domains[min(var.centro, length(data.oci_identity_availability_domains.centri.availability_domains)) - 1].name
  compartment_id      = local.compartimento
  display_name        = "atlante"
  shape               = "VM.Standard.A1.Flex"
  shape_config {
    ocpus         = 2
    memory_in_gbs = 12
  }
  create_vnic_details {
    subnet_id        = oci_core_subnet.sottorete.id
    assign_public_ip = true
    hostname_label   = "atlante"
  }
  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = 200
  }
  metadata = {
    user_data = base64encode(templatefile("${path.module}/avvio.sh.tpl", {
      segreto  = var.segreto
      mac      = var.mac
      installa = var.installa
    }))
  }
  # la macchina poi si aggiorna da sola: un'immagine nuova di Ubuntu non deve ricrearla
  lifecycle {
    ignore_changes = [source_details[0].source_id, metadata]
  }
}

output "indirizzo_pubblico" {
  value = oci_core_instance.atlante.public_ip
}
