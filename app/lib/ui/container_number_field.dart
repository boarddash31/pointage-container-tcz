import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../domain/container_number.dart';

/// One native text editor: selection, Ctrl+A/C/X/V and contextual paste work together.
class ContainerNumberField extends StatefulWidget {
  const ContainerNumberField({super.key,required this.value,required this.focusNode,required this.onChanged,this.onSubmitted});
  final String value;
  final FocusNode focusNode;
  final ValueChanged<String> onChanged;
  final VoidCallback? onSubmitted;
  @override State<ContainerNumberField> createState()=>_ContainerNumberFieldState();
}
class _ContainerNumberFieldState extends State<ContainerNumberField>{
  late final controller=TextEditingController(text:widget.value);
  @override void didUpdateWidget(covariant ContainerNumberField oldWidget){
    super.didUpdateWidget(oldWidget);
    if(controller.text!=widget.value)controller.value=TextEditingValue(text:widget.value,selection:TextSelection.collapsed(offset:widget.value.length));
  }
  @override void dispose(){controller.dispose();super.dispose();}
  @override Widget build(BuildContext context){
    final valid=ContainerNumber.isValid(widget.value),expected=ContainerNumber.expectedCheckDigit(widget.value);
    return Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      TextField(controller:controller,focusNode:widget.focusNode,
        textCapitalization:TextCapitalization.characters,textInputAction:TextInputAction.next,
        inputFormatters:[FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9]')),_Uppercase(),LengthLimitingTextInputFormatter(11)],
        decoration:const InputDecoration(hintText:'ABCU1234567',counterText:'',prefixIcon:Icon(Icons.inventory_2_outlined)),
        style:const TextStyle(letterSpacing:2,fontWeight:FontWeight.w600),
        onChanged:widget.onChanged,onSubmitted:(_)=>widget.onSubmitted?.call(),
      ),
      if(valid)const Padding(padding:EdgeInsets.only(top:6),child:Text('Numéro ISO 6346 conforme et vérifié',style:TextStyle(color:Color(0xff168846))))
      else if(widget.value.length>=10&&expected!=null)Padding(padding:const EdgeInsets.only(top:6),child:Text('Chiffre de contrôle attendu : $expected',style:const TextStyle(color:Colors.orange))),
    ]);
  }
}
class _Uppercase extends TextInputFormatter{
  @override TextEditingValue formatEditUpdate(TextEditingValue oldValue,TextEditingValue newValue)=>newValue.copyWith(text:newValue.text.toUpperCase());
}
