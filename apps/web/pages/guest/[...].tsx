import Image from "next/image"

export default function GuestQrPage({
  query,
}: {
  query?: { token?: string }
}) {
  // Get token from query parameter, or use demo token
  const token = query?.token || "guest-demo-token-12345"

  // Generate QR code using Google Chart API
  const encodedToken = encodeURIComponent(token)
  const qrUrl = "https://chart.googleapis.com/chart?chs=300x300&cht=qr&t=H&chl=" + encodedToken

  return (
    <div className="min-h-screen bg-gray-50 p-6 flex flex-col items-center">
      <h1 className="text-2xl font-bold mb-6 text-gray-900">
        Guest Dashboard Access
      </h1>

      <p className="text-gray-600 mb-8">
        Scan the QR code below or copy the token to access the dashboard as a Guest.
      </p>

      {/* QR Code Image */}
      <div className="mb-8">
        <Image
          src={qrUrl}
          alt="Guest access QR code"
          width={300}
          height={300}
          className="border rounded-lg"
        />
      </div>

      {/* Token Display */}
      <div className="bg-white p-4 rounded-lg shadow mb-8 max-w-md w-full">
        <h3 className="font-medium mb-2 text-gray-700">
          Access Token
        </h3>
        <code className="block bg-gray-100 p-3 rounded font-mono text-sm select-all">
          {token}
        </code>
        <p className="text-xs text-gray-500 mt-2">
          Copy this token or scan the QR code to log in as Guest
        </p>
      </div>

      {/* Instructions */}
      <div className="bg-blue-50 border-l-4 border-blue-500 p-4 rounded mb-8 max-w-md w-full">
        <p className="font-medium text-blue-800">
          How to use:
        </p>
        <ul className="list-disc list-inside text-gray-700 space-y-1">
          <li>
            Scan the QR code with your phone's camera or a QR scanner app
          </li>
          <li>
            Or copy the token above and use it in the dashboard login page
          </li>
          <li>
            Once logged in, you'll have Guest access to view dashboard data
          </li>
        </ul>
      </div>

      {/* Copy button */}
      <div className="mb-6">
        <button
          onClick={() => {
            navigator.clipboard.writeText(token)
            alert("Token copied to clipboard!")
          }}
          className="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 transition-colors"
        >
          Copy Token
        </button>
      </div>
    </div>
  )
}