import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Clock } from "lucide-react";

interface PlaceholderPageProps {
  title: string;
  description: string;
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <div className="flex flex-col gap-6 p-8 max-w-5xl mx-auto w-full">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="text-muted-foreground mt-2 text-lg">{description}</p>
      </div>

      <Card className="mt-8 border-dashed shadow-sm bg-muted/30">
        <CardHeader className="flex flex-col items-center justify-center pt-16 pb-6 text-center">
          <div className="w-16 h-16 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-4">
            <Clock className="w-8 h-8" />
          </div>
          <CardTitle className="text-xl font-medium">Em breve</CardTitle>
          <CardDescription className="text-base max-w-md mt-2">
            Esta funcionalidade é intencional e estará disponível na próxima fase do projeto.
          </CardDescription>
        </CardHeader>
        <CardContent className="pb-16" />
      </Card>
    </div>
  );
}
