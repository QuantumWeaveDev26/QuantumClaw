package ai.quantumweave.qone

import android.app.Application

class QoneApp : Application() {

    override fun onCreate() {
        super.onCreate()
        NotificationHelper.createChannels(this)
        QoneNotificationWorker.schedulePeriodic(this)
    }
}
