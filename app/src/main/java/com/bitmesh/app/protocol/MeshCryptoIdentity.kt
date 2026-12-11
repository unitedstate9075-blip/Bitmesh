package com.bitmesh.app.protocol

import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.UUID

data class LocalCryptoIdentity(
    val peerId: String,
    val handle: String,
    val keyPair: KeyPair?,
    val publicKeyHex: String
)

object MeshCryptoIdentity {
    fun generate(handlePrefix: String = "droid"): LocalCryptoIdentity {
        val keyPair = generateEcKeyPair()
        val pubBytes = keyPair?.public?.encoded ?: UUID.randomUUID().toString().toByteArray()
        val sha256 = MessageDigest.getInstance("SHA-256").digest(pubBytes)
        val peerId = sha256.take(4).joinToString("") { "%02x".format(it) }
        return LocalCryptoIdentity(
            peerId = peerId,
            handle = "@${handlePrefix}_${peerId.take(4)}",
            keyPair = keyPair,
            publicKeyHex = pubBytes.joinToString("") { "%02x".format(it) }
        )
    }

    private fun generateEcKeyPair(): KeyPair? {
        for (curve in listOf("secp256r1", "prime256v1")) {
            val attempt = runCatching {
                val generator = KeyPairGenerator.getInstance("EC")
                generator.initialize(ECGenParameterSpec(curve))
                generator.generateKeyPair()
            }.getOrNull()
            if (attempt != null) return attempt
        }
        return null
    }

    fun sign(identity: LocalCryptoIdentity, data: ByteArray): ByteArray {
        val privateKey = identity.keyPair?.private
        if (privateKey != null) {
            runCatching {
                val sig = Signature.getInstance("SHA256withECDSA")
                sig.initSign(privateKey)
                sig.update(data)
                return sig.sign()
            }
        }
        return MessageDigest.getInstance("SHA-256").digest(data)
    }
}
